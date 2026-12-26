//!native
//!optimize 2

/**
 * @fileoverview Estimates game progression and item acquisition times.
 *
 * This service provides:
 * - Calculating time to obtain items based on revenue and requirements
 * - Simulating optimal progression paths and upgrade purchases
 * - Posting progression reports to Discord and in-game
 * - Utility methods for revenue, price, and item calculations
 *
 * @since 1.0.0
 */

import { getAllInstanceInfo } from "@antivivi/vrldk";
import { Service } from "@flamework/core";
import { OnoeNum } from "@rbxts/serikanum";
import { HttpService, Workspace } from "@rbxts/services";
import { Environment } from "@rbxts/ui-labs";
import ResetService from "server/services/ResetService";
import RevenueService from "server/services/RevenueService";
import CurrencyService from "server/services/data/CurrencyService";
import DataService from "server/services/data/DataService";
import NamedUpgradeService from "server/services/data/NamedUpgradeService";
import CurrencyBundle from "shared/currency/CurrencyBundle";
import CurrencyMap from "shared/currency/CurrencyMap";
import { RESET_LAYERS } from "shared/currency/mechanics/ResetLayer";
import Droplet from "shared/item/Droplet";
import Item from "shared/item/Item";
import Furnace from "shared/item/traits/Furnace";
import { IOperative } from "shared/item/traits/Operative";
import Charger from "shared/item/traits/generator/Charger";
import Generator from "shared/item/traits/generator/Generator";
import Items from "shared/items/Items";
import AwesomeManumaticPurifier from "shared/items/negative/felixthea/AwesomeManumaticPurifier";

declare global {
    interface Assets {}

    interface _G {
        EstimateProgress?: () => void;
        ProgressEstimated?: (message: string) => void;
    }
}

type ItemProgressionStats = {
    revenue: CurrencyBundle;
    priceLabel?: string;
    item?: Item;
    timeToObtain?: OnoeNum;
    limitingCurrency?: Currency;
};

type ProfilingStats = {
    calculateRevenueTime: number;
    calculateRevenueCount: number;
    getNextItemTime: number;
    getNextItemCount: number;
    findShopTime: number;
    findShopCount: number;
    // Deeper profiling for calculateRevenue
    calcRevFirstLoopTime: number;
    calcRevSecondLoopTime: number;
    calcRevDropletLoopTime: number;
    calcRevChargerTime: number;
    calcRevOtherTime: number;
    // Even deeper for droplet loop
    dropletGetInstanceInfoTime: number;
    dropletSetUpgradesTime: number;
    dropletCalculateValueTime: number;
    dropletApplyFurnacesTime: number;
};

type SerializedCurrencyAmount = {
    currency: string;
    formatted: string;
    single: number;
};

type ProgressionReportEntry = {
    order: number;
    itemId: string;
    itemName: string;
    difficulty: string;
    timeToObtainSeconds: number;
    timeToObtainLabel: string;
    cumulativeTimeSeconds: number;
    cumulativeTimeLabel: string;
    priceLabel?: string;
    limitingCurrency?: Currency;
    limitingCurrencyLabel: string;
    isLong: boolean;
    revenueBreakdown: SerializedCurrencyAmount[];
    formulaResult?: string;
    upgraderDetails?: string;
};

type ProfilingReport = ProfilingStats & {
    otherOperationsTime: number;
    totalExecutionTime: number;
};

type PurchaseCandidate = {
    item: Item;
    price: CurrencyBundle;
    timeToObtain: OnoeNum;
    limitingCurrency?: Currency;
};

/** An upgrade a droplet can receive along a route, with the damage it deals (negative for healing). */
type RouteUpgrade = {
    info: UpgradeInfo;
    itemId: string;
    damage: number;
};

type UnobtainedItemEntry = {
    itemId: string;
    itemName: string;
    difficulty: string;
    reason: string;
};

/** Seconds of revenue the simulated player is assumed to hold when evaluating balance-dependent formulas. */
const BALANCE_WINDOW_SECONDS = 500;

/** Items that would take longer than this to afford are treated as unobtainable. */
const MAX_TIME_TO_OBTAIN_SECONDS = 1e6;

/**
 * An item that neither raises revenue nor unlocks other items is only bought ahead of the next useful item
 * when it costs at most this fraction of that item's time. Otherwise it is deferred until revenue makes it cheap.
 */
const DEFER_RATIO = 0.05;

/** Non-useful items at or below this many seconds are always bought immediately. */
const DEFER_FLOOR_SECONDS = 1;

/** Relative revenue gain below which an item is not considered to increase revenue. */
const REVENUE_GAIN_EPSILON = 1e-6;

/** Revenue is recalculated until no currency changes by more than this fraction between iterations. */
const REVENUE_CONVERGENCE_TOLERANCE = 0.01;

/** Maximum number of revenue recalculations per step, in case balance-dependent formulas never settle. */
const MAX_REVENUE_ITERATIONS = 8;

/** The game allows at most this many limited chargers to boost a single generator. */
const CHARGER_LIMIT = 2;

const stripOperativeToOneCurrency = (operative: IOperative, currency: Currency) => {
    const newOperative = {} as IOperative;
    const addValue = operative.add?.get(currency);
    if (addValue !== undefined) {
        newOperative.add = new CurrencyBundle().set(currency, addValue);
    }
    const mulValue = operative.mul?.get(currency);
    if (mulValue !== undefined) {
        newOperative.mul = new CurrencyBundle().set(currency, mulValue);
    }
    const powValue = operative.pow?.get(currency);
    if (powValue !== undefined) {
        newOperative.pow = new CurrencyBundle().set(currency, powValue);
    }

    return newOperative;
};

/**
 * Service that estimates progression, calculates optimal paths, and posts reports.
 */
@Service()
export default class ProgressionEstimationService {
    /**
     * Map of Droplet to their corresponding model instance in Workspace.
     * Used for simulating droplet upgrades and value calculations.
     */
    readonly MODEL_PER_DROPLET = new Map<Droplet, BasePart>();

    readonly inventory: Map<string, number>;
    readonly bought: Map<string, number>;

    /** Clock used for profiling. Replaceable, since `os.clock` does not follow real time in r-engine. */
    clock = () => os.clock();

    /** IDs of items that act as shops for at least one other item. */
    private readonly shopIds = new Set<string>();

    /** For each item ID, the items that require it as a crafting ingredient and the amount they require. */
    private readonly dependentsPerItem = new Map<string, Array<[Item, number]>>();

    /**
     * Sum of droplet values across every furnace/cauldron route from the last {@link calculateRevenue} call.
     * Unlike revenue, which only counts the best route, this rises when any route improves, such as an upgrader
     * that does not yet beat the cauldron route but will once combined with other upgraders.
     */
    private lastRoutePotential = new CurrencyBundle();

    /** Cached number of `Laser` parts per item ID. */
    private readonly laserCountPerItem = new Map<string, number>();

    private profilingStats: ProfilingStats = {
        calculateRevenueTime: 0,
        calculateRevenueCount: 0,
        getNextItemTime: 0,
        getNextItemCount: 0,
        findShopTime: 0,
        findShopCount: 0,
        calcRevFirstLoopTime: 0,
        calcRevSecondLoopTime: 0,
        calcRevDropletLoopTime: 0,
        calcRevChargerTime: 0,
        calcRevOtherTime: 0,
        dropletGetInstanceInfoTime: 0,
        dropletSetUpgradesTime: 0,
        dropletCalculateValueTime: 0,
        dropletApplyFurnacesTime: 0,
    };

    constructor(
        private revenueService: RevenueService,
        private currencyService: CurrencyService,
        private namedUpgradeService: NamedUpgradeService,
        private dataService: DataService,
        private resetService: ResetService,
    ) {
        this.inventory = dataService.empireData.items.inventory;
        this.bought = dataService.empireData.items.bought;

        Environment.OriginalG.EstimateProgress = () => this.estimate();
    }

    /**
     * Populates the MODEL_PER_DROPLET map with instantiated droplet models.
     * @returns A cleanup function to destroy the instantiated models.
     */
    populateDropletModels() {
        this.MODEL_PER_DROPLET.clear();
        for (const droplet of Droplet.DROPLETS) {
            this.MODEL_PER_DROPLET.set(droplet, droplet.getInstantiator(Workspace)());
        }
        return () => {
            for (const [, model] of this.MODEL_PER_DROPLET) {
                model.Destroy();
            }
            this.MODEL_PER_DROPLET.clear();
        };
    }

    /**
     * Gets how many separate lasers an item's model has, assuming droplets are routed through all of them.
     * Items without any `Laser` parts (e.g. those with custom triggers) count as a single upgrade.
     *
     * @param item The item to check.
     */
    getLaserCount(item: Item) {
        const cached = this.laserCountPerItem.get(item.id);
        if (cached !== undefined) return cached;

        let count = 0;
        const model = item.MODEL;
        if (model !== undefined) {
            for (const descendant of model.GetDescendants()) {
                if (descendant.Name === "Laser" && descendant.IsA("BasePart")) count++;
            }
        }
        count = math.max(count, 1);
        this.laserCountPerItem.set(item.id, count);
        return count;
    }

    /**
     * Checks if a price is free (all currencies are zero).
     *
     * @param price The price bundle to check.
     */
    isPriceFree(price: CurrencyBundle) {
        for (const [_, amount] of price.amountPerCurrency) {
            if (amount.moreThan(0)) {
                return false;
            }
        }
        return true;
    }

    /**
     * Gets the highest iteration of an item that is free.
     *
     * @param item The item to check.
     */
    getFreeIterations(item: Item) {
        let highestIteration = 0;
        for (const [iteration, price] of item.pricePerIteration) {
            if (this.isPriceFree(price) && iteration > highestIteration) {
                highestIteration = iteration;
            }
        }
        // if (item.defaultPrice !== undefined && this.isPriceFree(item.defaultPrice)) {
        //     highestIteration = math.max(highestIteration, 10);
        // }
        return highestIteration;
    }

    /**
     * Calculates the minimum time to obtain a specified revenue with the specified price.
     * Returns a tuple of (max time, limiting currency) or undefined if not possible.
     *
     * @param revenue The revenue per second.
     * @param price The price to reach.
     */
    getTimeToReachPrice(revenue: CurrencyBundle, price: CurrencyBundle) {
        let maxTime = new OnoeNum(0);
        let limitingCurrency: Currency | undefined;
        for (const [currency, amount] of price.amountPerCurrency) {
            const revenueAmount = revenue.get(currency);
            if (revenueAmount === undefined || revenueAmount.lessEquals(0)) return $tuple(undefined, undefined); // revenue cannot generate this currency, impossible to obtain

            const t = amount.div(revenueAmount);
            if (t.moreThan(maxTime)) {
                maxTime = t;
                limitingCurrency = currency;
            }
        }
        return $tuple(maxTime, limitingCurrency);
    }

    /**
     * Gets the price of the next iteration of an item, or undefined if no further iterations can be bought.
     *
     * @param item The item to check.
     */
    getNextPrice(item: Item) {
        const nextIteration = (this.bought.get(item.id) ?? 0) + 1;
        const price = item.pricePerIteration.get(nextIteration);
        if (price !== undefined) return price;
        // Items with a default price can only be bought once; otherwise they would be bought forever.
        return nextIteration === 1 ? item.defaultPrice : undefined;
    }

    /**
     * Explains why an item cannot be bought with the current inventory, or returns undefined if it can be bought.
     *
     * @param item The item to check.
     */
    getLockReason(item: Item): string | undefined {
        for (const [requiredItemId, requiredAmount] of item.requiredItems) {
            const requiredItem = Items.getItem(requiredItemId);
            if (requiredItem === undefined) continue;
            if ((this.inventory.get(requiredItemId) ?? 0) < requiredAmount) {
                return `Requires ${requiredAmount}x ${requiredItem.name}`;
            }
        }

        if (item.shopsSoldIn.isEmpty()) return "Not sold in any shop";
        const shopNames = new Array<string>();
        for (const shop of item.shopsSoldIn) {
            if (shop.pricePerIteration.isEmpty() || (this.inventory.get(shop.id) ?? 0) > 0) return undefined;
            shopNames.push(shop.name);
        }
        return `Shop not owned (${shopNames.join(", ")})`;
    }

    /**
     * Lists every item that can currently be bought within {@link MAX_TIME_TO_OBTAIN_SECONDS}, sorted by time to obtain.
     *
     * @param revenue Current revenue per second.
     */
    getPurchaseCandidates(revenue: CurrencyBundle) {
        const candidates = new Array<PurchaseCandidate>();
        for (const [, item] of Items.itemsPerId) {
            const price = this.getNextPrice(item);
            if (price === undefined || this.getLockReason(item) !== undefined) continue;

            const [timeToObtain, limitingCurrency] = this.getTimeToReachPrice(revenue, price);
            if (timeToObtain === undefined || timeToObtain.moreThan(MAX_TIME_TO_OBTAIN_SECONDS)) continue;
            candidates.push({ item, price, timeToObtain, limitingCurrency });
        }
        candidates.sort((a, b) => a.timeToObtain.lessThan(b.timeToObtain));
        return candidates;
    }

    /**
     * Returns a copy of an inventory after buying an item, consuming its crafting ingredients.
     *
     * @param inventory The inventory to copy.
     * @param item The item being bought.
     */
    private getInventoryAfterPurchase(inventory: Map<string, number>, item: Item) {
        const result = new Map<string, number>();
        for (const [itemId, amount] of inventory) {
            result.set(itemId, amount);
        }
        ProgressionEstimationService.applyPurchase(result, item);
        return result;
    }

    /**
     * Adds an item to an inventory and removes its crafting ingredients.
     *
     * @param inventory The inventory to modify.
     * @param item The item being bought.
     */
    private static applyPurchase(inventory: Map<string, number>, item: Item) {
        inventory.set(item.id, (inventory.get(item.id) ?? 0) + 1);
        for (const [requiredItemId, amount] of item.requiredItems) {
            if (Items.getItem(requiredItemId) === undefined) continue;
            const remaining = (inventory.get(requiredItemId) ?? 0) - amount;
            if (remaining > 0) {
                inventory.set(requiredItemId, remaining);
            } else {
                inventory.delete(requiredItemId);
            }
        }
    }

    /**
     * Whether owning one more of an item is needed to unlock another item, either as a shop or a crafting ingredient.
     *
     * @param item The item to check.
     */
    private unlocksProgress(item: Item) {
        const owned = this.inventory.get(item.id) ?? 0;
        if (owned === 0 && this.shopIds.has(item.id)) return true;

        const dependents = this.dependentsPerItem.get(item.id);
        if (dependents === undefined) return false;
        for (const [dependent, requiredAmount] of dependents) {
            if (owned < requiredAmount && this.getNextPrice(dependent) !== undefined) return true;
        }
        return false;
    }

    /**
     * Whether any currency in `after` exceeds the same currency in `before`.
     *
     * @param before The baseline amounts.
     * @param after The amounts to compare.
     * @param tolerance Relative increase required to count as a gain.
     */
    private static hasGain(before: CurrencyBundle, after: CurrencyBundle, tolerance = REVENUE_GAIN_EPSILON) {
        for (const [currency, amount] of after.amountPerCurrency) {
            const previous = before.get(currency);
            if (previous === undefined || previous.lessEquals(0)) {
                if (amount.moreThan(0)) return true;
                continue;
            }
            if (amount.moreThan(previous.mul(1 + tolerance))) return true;
        }
        return false;
    }

    /**
     * Whether an item has any trait that {@link calculateRevenue} reads. Items without one cannot change revenue.
     *
     * @param item The item to check.
     */
    private static affectsRevenue(item: Item) {
        return (
            item.id === AwesomeManumaticPurifier.id ||
            item.findTrait("Dropper") !== undefined ||
            item.findTrait("Upgrader") !== undefined ||
            item.findTrait("Furnace") !== undefined ||
            item.findTrait("Generator") !== undefined ||
            item.findTrait("Charger") !== undefined ||
            item.findTrait("Clicker") !== undefined ||
            item.findTrait("UpgradeBoard") !== undefined ||
            item.findTrait("Condenser") !== undefined ||
            item.findTrait("Transformer") !== undefined
        );
    }

    /**
     * Whether buying an item would make progress, either by unlocking other items, increasing revenue,
     * or improving any droplet route.
     *
     * @param item The item to check.
     * @param balance The balance to emulate for revenue calculations.
     * @param revenue Revenue with the current inventory at that balance.
     * @param routePotential Route potential with the current inventory at that balance.
     */
    private isUsefulPurchase(
        item: Item,
        balance: CurrencyBundle,
        revenue: CurrencyBundle,
        routePotential: CurrencyBundle,
    ) {
        if (this.unlocksProgress(item)) return true;
        if (!ProgressionEstimationService.affectsRevenue(item)) return false;

        // Hypothetical upgrade boards buy named upgrades while calculating revenue, so restore them afterwards.
        const upgrades = this.namedUpgradeService.upgrades;
        const upgradesBefore = new Array<[string, number]>();
        for (const entry of upgrades) {
            upgradesBefore.push(entry);
        }
        const newRevenue = this.calculateRevenue(balance, this.getInventoryAfterPurchase(this.inventory, item));
        upgrades.clear();
        for (const [upgradeId, amount] of upgradesBefore) {
            upgrades.set(upgradeId, amount);
        }

        return (
            ProgressionEstimationService.hasGain(revenue, newRevenue) ||
            ProgressionEstimationService.hasGain(routePotential, this.lastRoutePotential)
        );
    }

    /**
     * Chooses which candidate to buy next. The cheapest item that makes progress is preferred; items that make no
     * progress are deferred unless they are cheap relative to it, since they only get cheaper as revenue grows.
     *
     * @param candidates Purchase candidates sorted by time to obtain.
     * @param balance The balance to emulate for revenue calculations.
     * @param revenue Revenue with the current inventory at that balance.
     * @param routePotential Route potential with the current inventory at that balance.
     */
    private choosePurchase(
        candidates: PurchaseCandidate[],
        balance: CurrencyBundle,
        revenue: CurrencyBundle,
        routePotential: CurrencyBundle,
    ) {
        const cheapest = candidates[0];
        if (cheapest === undefined) return undefined;

        for (const candidate of candidates) {
            if (!this.isUsefulPurchase(candidate.item, balance, revenue, routePotential)) continue;
            if (candidate === cheapest) return candidate;

            const deferLimit = OnoeNum.max(candidate.timeToObtain.mul(DEFER_RATIO), new OnoeNum(DEFER_FLOOR_SECONDS));
            return cheapest.timeToObtain.lessEquals(deferLimit) ? cheapest : candidate;
        }
        return cheapest;
    }

    /**
     * Finds the next item to buy and the time to obtain it, given the current inventory.
     *
     * @param previousRevenue Revenue from the previous step, used to emulate the player's balance.
     */
    getNextItem(previousRevenue: CurrencyBundle): ItemProgressionStats {
        const startTime = this.clock();

        // Revenue depends on balance through formulas and reset rewards, and the balance is BALANCE_WINDOW_SECONDS
        // of revenue. Iterate towards that fixed point so a purchase's effect is not lagged across later steps.
        let balance = previousRevenue.mulConstant(BALANCE_WINDOW_SECONDS);
        let revenue = this.calculateRevenue(balance, this.inventory);
        for (let i = 1; i < MAX_REVENUE_ITERATIONS; i++) {
            const nextBalance = revenue.mulConstant(BALANCE_WINDOW_SECONDS);
            const nextRevenue = this.calculateRevenue(nextBalance, this.inventory);
            const settled =
                !ProgressionEstimationService.hasGain(revenue, nextRevenue, REVENUE_CONVERGENCE_TOLERANCE) &&
                !ProgressionEstimationService.hasGain(nextRevenue, revenue, REVENUE_CONVERGENCE_TOLERANCE);
            balance = nextBalance;
            revenue = nextRevenue;
            if (settled) break;
        }
        const routePotential = this.lastRoutePotential;
        const chosen = this.choosePurchase(this.getPurchaseCandidates(revenue), balance, revenue, routePotential);

        this.profilingStats.getNextItemTime += this.clock() - startTime;
        this.profilingStats.getNextItemCount++;
        return {
            revenue,
            priceLabel: chosen?.price.toString() ?? "N/A",
            item: chosen?.item,
            timeToObtain: chosen?.timeToObtain,
            limitingCurrency: chosen?.limitingCurrency,
        };
    }

    /**
     * Buys all upgrades in the provided list, using free purchases.
     *
     * @param upgrades List of upgrade IDs.
     */
    maxUpgradeBoard(upgrades: string[]) {
        for (const id of upgrades) {
            const purchase = () => this.namedUpgradeService.buyUpgrade(id, undefined, undefined, true);
            let i = 0;
            while (purchase()) {
                i++;
                if (i > 1000) {
                    warn(`Max upgrade loop detected for ${id}`);
                    break;
                }
            }
        }
    }

    /**
     * Indexes shops and crafting dependencies so purchases that unlock other items can be recognised.
     */
    private indexItemRelationships() {
        this.shopIds.clear();
        this.dependentsPerItem.clear();
        for (const [, item] of Items.itemsPerId) {
            for (const shop of item.shopsSoldIn) {
                this.shopIds.add(shop.id);
            }
            for (const [requiredItemId, amount] of item.requiredItems) {
                let dependents = this.dependentsPerItem.get(requiredItemId);
                if (dependents === undefined) {
                    dependents = [];
                    this.dependentsPerItem.set(requiredItemId, dependents);
                }
                dependents.push([item, amount]);
            }
        }
    }

    /**
     * Explains why an item was never bought during the simulation.
     *
     * @param item The item to explain.
     * @param revenue Revenue at the end of the simulation.
     */
    private getUnobtainedReason(item: Item, revenue: CurrencyBundle) {
        const price = this.getNextPrice(item);
        if (price === undefined) return "No price";

        const lockReason = this.getLockReason(item);
        if (lockReason !== undefined) return lockReason;

        const missingIncome = new Array<string>();
        for (const [currency, amount] of price.amountPerCurrency) {
            if (amount.lessEquals(0)) continue;
            const income = revenue.get(currency);
            if (income === undefined || income.lessEquals(0)) missingIncome.push(currency);
        }
        if (!missingIncome.isEmpty()) return `No income for ${missingIncome.join(", ")}`;

        const [timeToObtain] = this.getTimeToReachPrice(revenue, price);
        return `Takes ${timeToObtain?.toString() ?? "?"}s at final revenue (cutoff ${MAX_TIME_TO_OBTAIN_SECONDS}s)`;
    }

    /**
     * Simulates progression from a fresh save, buying the next most sensible item until nothing else is obtainable.
     *
     * @returns The purchases in order and the items that were never bought.
     */
    getProgression() {
        this.revenueService.weatherBoostEnabled = false;
        this.dataService.softWipe();
        this.indexItemRelationships();
        const inventory = this.inventory;
        const bought = this.bought;

        const cleanup = this.populateDropletModels();

        for (const [id, item] of Items.itemsPerId) {
            const freeIterations = this.getFreeIterations(item);
            if (freeIterations > 0) {
                inventory.set(id, freeIterations);
                bought.set(id, freeIterations);
            }
        }

        let lastRevenue = new CurrencyBundle();
        const allStats = new Array<ItemProgressionStats>();
        while (true) {
            const stats = this.getNextItem(lastRevenue);
            lastRevenue = stats.revenue;
            const item = stats.item;
            if (item === undefined || stats.timeToObtain === undefined) break;

            allStats.push(stats);
            ProgressionEstimationService.applyPurchase(inventory, item);
            bought.set(item.id, (bought.get(item.id) ?? 0) + 1);
        }

        const unobtained = new Array<UnobtainedItemEntry>();
        for (const [itemId, item] of Items.itemsPerId) {
            if ((bought.get(itemId) ?? 0) > 0) continue;
            unobtained.push({
                itemId,
                itemName: item.name,
                difficulty: item.difficulty?.name ?? "Unknown",
                reason: this.getUnobtainedReason(item, lastRevenue),
            });
        }

        cleanup();
        return { progression: allStats, unobtained };
    }

    /**
     * Total healing provided by the healers in a route.
     *
     * @param upgrades The upgrades in the route.
     */
    private static getHealing(upgrades: RouteUpgrade[]) {
        let healing = 0;
        for (const upgrade of upgrades) {
            if (upgrade.damage < 0) healing -= upgrade.damage;
        }
        return healing;
    }

    /**
     * Compares two droplet values as the sum of log10 ratios across every currency in the reference.
     * A currency dropping to zero counts as a large loss.
     *
     * @param value The value to score.
     * @param reference The value to compare against.
     */
    private static getLogGain(value: CurrencyBundle, reference: CurrencyBundle) {
        let gain = 0;
        for (const [currency, referenceAmount] of reference.amountPerCurrency) {
            const referenceLog = referenceAmount.log10()?.revert();
            if (referenceLog === undefined) continue;
            const amount = value.get(currency);
            const valueLog = amount?.log10()?.revert();
            gain += valueLog === undefined ? -1e6 : valueLog - referenceLog;
        }
        return gain;
    }

    /**
     * Values a droplet route while accounting for droplet health. Healers are always used. Damaging upgraders are
     * only used while they are worth more than the value lost to the health nerf, and never so many that the droplet
     * is destroyed. Damagers are added in order of value gained per point of damage, choosing the best cutoff.
     *
     * The value of each damager is measured once per `gainsKey` and reused, since upgrader boosts are mostly
     * multiplicative and so affect droplets carrying the same currencies alike.
     *
     * @param upgrades Every upgrade available to the route.
     * @param startingHealth The droplet's starting health.
     * @param evaluate Values the droplet with the given upgrades at the given health.
     * @param gainsCache Per-instance log10 gain of each damager item, keyed by `gainsKey`.
     * @param gainsKey Identifies routes and droplets whose damager gains can be shared.
     */
    private evaluateWithBestDamagers(
        upgrades: RouteUpgrade[],
        startingHealth: number,
        evaluate: (upgrades: RouteUpgrade[], health: number) => CurrencyBundle,
        gainsCache: Map<string, Map<string, number>>,
        gainsKey: string,
    ) {
        const maxHealth = startingHealth + ProgressionEstimationService.getHealing(upgrades);
        let totalDamage = 0;
        const instancesPerDamager = new Map<string, RouteUpgrade[]>();
        const safeUpgrades = new Array<RouteUpgrade>();
        for (const upgrade of upgrades) {
            if (upgrade.damage <= 0) {
                safeUpgrades.push(upgrade);
                continue;
            }
            totalDamage += upgrade.damage;
            let instances = instancesPerDamager.get(upgrade.itemId);
            if (instances === undefined) {
                instances = [];
                instancesPerDamager.set(upgrade.itemId, instances);
            }
            instances.push(upgrade);
        }

        // Without a health nerf, every upgrade can be used.
        if (maxHealth - totalDamage >= 100) return evaluate(upgrades, maxHealth - totalDamage);

        // Estimate how much each damaging instance is worth, ignoring health.
        let gains = gainsCache.get(gainsKey);
        if (gains === undefined) {
            gains = new Map();
            const reference = evaluate(upgrades, 100);
            for (const [damagerId, instances] of instancesPerDamager) {
                const without = new Array<RouteUpgrade>();
                for (const upgrade of upgrades) {
                    if (upgrade.itemId !== damagerId) without.push(upgrade);
                }
                const loss = ProgressionEstimationService.getLogGain(evaluate(without, 100), reference);
                gains.set(damagerId, -loss / instances.size());
            }
            gainsCache.set(gainsKey, gains);
        }

        const ranked = new Array<{ upgrade: RouteUpgrade; gain: number; efficiency: number }>();
        for (const [damagerId, instances] of instancesPerDamager) {
            const gain = gains.get(damagerId) ?? 0;
            if (gain <= 0) continue;
            for (const upgrade of instances) {
                ranked.push({ upgrade, gain, efficiency: gain / upgrade.damage });
            }
        }
        ranked.sort((a, b) => a.efficiency > b.efficiency);

        // Pick how many of the best damagers to use, trading their gains against the health nerf.
        let bestCount = 0;
        let bestScore = maxHealth >= 100 ? 0 : math.log10(maxHealth / 100);
        let gainSoFar = 0;
        let health = maxHealth;
        for (let i = 0; i < ranked.size(); i++) {
            const entry = ranked[i];
            health -= entry.upgrade.damage;
            if (health <= 0) break;
            gainSoFar += entry.gain;
            const score = gainSoFar + (health >= 100 ? 0 : math.log10(health / 100));
            if (score > bestScore) {
                bestScore = score;
                bestCount = i + 1;
            }
        }

        const chosen = [...safeUpgrades];
        let chosenHealth = maxHealth;
        for (let i = 0; i < bestCount; i++) {
            chosen.push(ranked[i].upgrade);
            chosenHealth -= ranked[i].upgrade.damage;
        }
        return evaluate(chosen, chosenHealth);
    }

    /**
     * Calculates the revenue generated by itemsToUse if optimally used.
     * Simulates droplet upgrades, generators, furnaces, and reset layers.
     * @param balance The balance to emulate for calculations.
     * @param itemsToUse Map of item IDs to their amounts to consider for revenue.
     */
    calculateRevenue(balance: CurrencyBundle, itemsToUse: Map<string, number>): CurrencyBundle {
        const startTime = this.clock();
        this.currencyService.setAll(balance.amountPerCurrency);

        // Iterate through Droplet.DROPLETS instead of this map. Luau orders object keys by memory address, which would
        // make the estimate change whenever unrelated code does.
        const droplets = new Map<Droplet, number>();
        /** Upgrades a droplet can receive without becoming a sky droplet. */
        const regularUpgrades = new Array<RouteUpgrade>();
        /** Every upgrade, including sky upgraders that turn the droplet into a sky droplet. */
        const allUpgrades = new Array<RouteUpgrade>();
        let hasSkyUpgrader = false;
        const furnacePerCurrency = new Map<Currency, Furnace>();
        const cauldronPerCurrency = new Map<Currency, Furnace>();
        const condension = new CurrencyBundle();
        const namedUpgrades = new Array<string>();

        let generatorRevenue = new CurrencyBundle();
        if ((itemsToUse.get(AwesomeManumaticPurifier.id) ?? 0) > 0) {
            // assume the player is clicking the purifier 1 time every second
            generatorRevenue = generatorRevenue.add(new CurrencyBundle().set("Purifier Clicks", 1));
        }

        /** Every placeable copy of a limited charger, per currency. Only the best {@link CHARGER_LIMIT} apply. */
        const limitedChargersPerCurrency = new Map<Currency, Charger[]>();
        /** Chargers that ignore the limit and always apply, per currency. */
        const supplementaryChargersPerCurrency = new Map<Currency, Charger[]>();

        // first check
        const firstLoopStart = this.clock();
        for (const [itemId, amount] of itemsToUse) {
            if (amount <= 0) continue;
            const item = Items.getItem(itemId);
            if (item === undefined) continue;

            item.performFormula();

            const dropper = item.findTrait("Dropper");
            if (dropper !== undefined) {
                const droplet = dropper.droplet;
                if (droplet !== undefined) {
                    let dropRate = droplets.get(droplet) ?? 0;
                    if (dropper.item.id === "DropDropper") {
                        dropRate = 10;
                    } else {
                        dropRate += dropper.dropRate * amount;
                    }
                    droplets.set(droplet, dropRate);
                }
            }

            const upgrader = item.findTrait("Upgrader");
            if (upgrader !== undefined) {
                // Damage (or healing, if negative) is dealt every time the droplet is upgraded, i.e. once per laser.
                const damage = item.findTrait("Damager")?.damage ?? 0;
                // In-game, upgrades are keyed per placement and laser, so every laser of every copy compounds,
                // except for non-stacking upgraders which are keyed by item and apply only once.
                const upgradeCount = upgrader.isStacks === false ? 1 : amount * this.getLaserCount(item);
                for (let i = 0; i < upgradeCount; i++) {
                    const upgrade: RouteUpgrade = {
                        info: {
                            model: Workspace,
                            boost: upgrader,
                        },
                        itemId,
                        damage,
                    };
                    allUpgrades.push(upgrade);
                    if (upgrader.sky === true) {
                        hasSkyUpgrader = true;
                    } else {
                        regularUpgrades.push(upgrade);
                    }
                }
            }

            const furnace = item.findTrait("Furnace");
            // Feeder items (e.g. shatterers) have a furnace trait but never grant currency themselves.
            if (furnace !== undefined && furnace.isCalculatesFurnace === true) {
                for (const currency of furnace.getCurrencies()) {
                    const toModify: Map<Currency, Furnace> = furnace.isCauldron
                        ? cauldronPerCurrency
                        : furnacePerCurrency;
                    const previous = toModify.get(currency);
                    if (previous === undefined || previous.lessThan(furnace, currency)) {
                        toModify.set(currency, furnace);
                    }
                }
            }

            const generator = item.findTrait("Generator");
            if (generator !== undefined) {
                const passiveGain = generator.passiveGain;
                if (passiveGain !== undefined) {
                    const value = Generator.getValue(1, passiveGain, new Map());
                    CurrencyMap.mulConstant(value.amountPerCurrency, amount, true);
                    CurrencyMap.add(generatorRevenue.amountPerCurrency, value.amountPerCurrency, true);
                }
            }

            const charger = item.findTrait("Charger");
            if (charger !== undefined) {
                for (const currency of charger.getCurrencies()) {
                    if (charger.ignoreLimit) {
                        let supplementary = supplementaryChargersPerCurrency.get(currency);
                        if (supplementary === undefined) {
                            supplementary = [];
                            supplementaryChargersPerCurrency.set(currency, supplementary);
                        }
                        supplementary.push(charger);
                        continue;
                    }

                    let chargers = limitedChargersPerCurrency.get(currency);
                    if (chargers === undefined) {
                        chargers = [];
                        limitedChargersPerCurrency.set(currency, chargers);
                    }
                    // Copies beyond the limit can never charge the same generator.
                    for (let i = 0; i < math.min(amount, CHARGER_LIMIT); i++) {
                        chargers.push(charger);
                    }
                }
            }

            const clicker = item.findTrait("Clicker");
            if (clicker !== undefined) {
                generatorRevenue = generatorRevenue.add(
                    new CurrencyBundle().set("Purifier Clicks", clicker.getCPS() * amount),
                );
            }

            const upgradeBoard = item.findTrait("UpgradeBoard");
            if (upgradeBoard !== undefined) {
                for (const upgrade of upgradeBoard.upgrades) {
                    namedUpgrades.push(upgrade.id);
                }
            }

            const condenser = item.findTrait("Condenser");
            if (condenser !== undefined) {
                for (const [currency, _] of condenser.totalValue.amountPerCurrency) {
                    const previous = condension.get(currency) ?? new OnoeNum(1);
                    if (previous.moreThan(condenser.quota)) {
                        condension.set(currency, condenser.quota);
                    }
                }
            }
        }
        this.profilingStats.calcRevFirstLoopTime += this.clock() - firstLoopStart;
        this.maxUpgradeBoard(namedUpgrades);

        // second check
        const secondLoopStart = this.clock();
        for (const [itemId, amount] of itemsToUse) {
            if (amount <= 0) continue;
            const item = Items.getItem(itemId);
            if (item === undefined) continue;

            const transformer = item.findTrait("Transformer");
            if (transformer !== undefined) {
                for (const droplet of Droplet.DROPLETS) {
                    const dropRate = droplets.get(droplet);
                    if (dropRate === undefined) continue;
                    const result = transformer.getResult(droplet);
                    if (result === undefined || result === droplet) continue;
                    if (result.value.canAfford(droplet.value.amountPerCurrency)) {
                        droplets.delete(droplet);
                        let resultDropRate = droplets.get(result) ?? 0;
                        resultDropRate += dropRate;
                        droplets.set(result, resultDropRate);
                    }
                }
            }
        }
        this.profilingStats.calcRevSecondLoopTime += this.clock() - secondLoopStart;

        let revenue = new CurrencyBundle();
        let routePotential = new CurrencyBundle();

        // calculate droplets and its upgrades
        const dropletLoopStart = this.clock();
        const regularHealing = ProgressionEstimationService.getHealing(regularUpgrades);
        const damagerGainsCache = new Map<string, Map<string, number>>();

        for (const droplet of Droplet.DROPLETS) {
            const dropRate = droplets.get(droplet);
            if (dropRate === undefined) continue;
            const getInstanceStart = this.clock();
            const dropletModel = this.MODEL_PER_DROPLET.get(droplet)!;
            const instanceInfo = getAllInstanceInfo(dropletModel);
            this.profilingStats.dropletGetInstanceInfoTime += this.clock() - getInstanceStart;

            /**
             * Values the droplet when routed through the given upgrades into the best furnace or cauldron for each
             * currency. Cauldrons ignore upgraders unless the droplet is a sky droplet, and sky droplets are nerfed in
             * applyFinal. Returns an empty bundle if the droplet would be destroyed.
             */
            const evaluateRoute = (upgrades: RouteUpgrade[], sky: boolean, isCauldron: boolean, health: number) => {
                if (health <= 0) return new CurrencyBundle();

                const setUpgradesStart = this.clock();
                const upgradeMap = new Map<string, UpgradeInfo>();
                for (let i = 0; i < upgrades.size(); i++) {
                    upgradeMap.set(tostring(i), upgrades[i].info);
                }
                instanceInfo.upgrades = upgradeMap;
                instanceInfo.sky = sky ? true : undefined;
                instanceInfo.health = health;
                this.profilingStats.dropletSetUpgradesTime += this.clock() - setUpgradesStart;

                const calcValueStart = this.clock();
                const result = this.revenueService.calculateDropletValue(dropletModel);
                if (isCauldron) result.markAsCauldron();
                result.applySource();

                const operatives = isCauldron ? cauldronPerCurrency : furnacePerCurrency;
                for (const [currency] of CurrencyBundle.SORTED_DETAILS) {
                    const operative = operatives.get(currency);
                    if (operative !== undefined) {
                        result.applyOperative(stripOperativeToOneCurrency(operative, currency));
                    }
                }
                result.applyFinal();
                const value = result.coalesce();
                this.profilingStats.dropletCalculateValueTime += this.clock() - calcValueStart;
                return value;
            };

            const dropletCurrencies = new Array<string>();
            for (const [currency] of droplet.value.amountPerCurrency) {
                dropletCurrencies.push(currency);
            }
            dropletCurrencies.sort();
            const currencySignature = dropletCurrencies.join(",");

            // Both sky routes share the same upgrades, so they share damager gains too.
            const evaluateUpgradedRoute = (upgrades: RouteUpgrade[], sky: boolean, isCauldron: boolean) =>
                this.evaluateWithBestDamagers(
                    upgrades,
                    droplet.health,
                    (chosen, health) => evaluateRoute(chosen, sky, isCauldron, health),
                    damagerGainsCache,
                    `${sky}|${currencySignature}`,
                );

            // Healers still heal droplets headed into a cauldron even though their boosts are ignored.
            const routes = [
                evaluateUpgradedRoute(regularUpgrades, false, false),
                evaluateRoute([], false, true, droplet.health + regularHealing),
            ];
            if (hasSkyUpgrader) {
                routes.push(
                    evaluateUpgradedRoute(allUpgrades, true, false),
                    evaluateUpgradedRoute(allUpgrades, true, true),
                );
            }
            instanceInfo.sky = undefined;

            const applyFurnacesStart = this.clock();
            const value = new CurrencyBundle();
            for (const route of routes) {
                for (const [currency, amount] of route.amountPerCurrency) {
                    const best = value.get(currency);
                    if (best === undefined || amount.moreThan(best)) {
                        value.set(currency, amount);
                    }
                }
            }
            this.profilingStats.dropletApplyFurnacesTime += this.clock() - applyFurnacesStart;

            revenue = revenue.add(value.div(condension).mulConstant(dropRate));
            for (const route of routes) {
                routePotential = routePotential.add(route.div(condension).mulConstant(dropRate));
            }
        }
        this.profilingStats.calcRevDropletLoopTime += this.clock() - dropletLoopStart;
        const chargerStart = this.clock();
        for (let [currency, amount] of generatorRevenue.amountPerCurrency) {
            const chargers = limitedChargersPerCurrency.get(currency);
            if (chargers !== undefined) {
                chargers.sort((a, b) => b.lessThan(a, currency));
                for (let i = 0; i < math.min(chargers.size(), CHARGER_LIMIT); i++) {
                    amount = chargers[i].apply(new CurrencyBundle().set(currency, amount)).get(currency)!;
                }
            }
            const supplementaryChargers = supplementaryChargersPerCurrency.get(currency);
            if (supplementaryChargers !== undefined) {
                for (const charger of supplementaryChargers) {
                    amount = charger.apply(new CurrencyBundle().set(currency, amount)).get(currency)!;
                }
            }
            generatorRevenue.set(currency, amount);
        }
        this.profilingStats.calcRevChargerTime += this.clock() - chargerStart;
        revenue = revenue.add(generatorRevenue);

        // lastly, account for reset layer gains
        const otherStart = this.clock();
        for (const [_, resetLayer] of pairs(RESET_LAYERS)) {
            const reward = this.resetService.getResetReward(resetLayer);
            if (reward === undefined) continue;
            revenue = revenue.add(reward.divConstant(BALANCE_WINDOW_SECONDS));
        }
        this.profilingStats.calcRevOtherTime += this.clock() - otherStart;

        this.profilingStats.calculateRevenueTime += this.clock() - startTime;
        this.profilingStats.calculateRevenueCount++;
        this.lastRoutePotential = routePotential;
        return revenue;
    }

    private serializeCurrencyBundle(bundle: CurrencyBundle) {
        const amounts = new Array<SerializedCurrencyAmount>();
        for (const [currency] of CurrencyBundle.SORTED_DETAILS) {
            const amount = bundle.amountPerCurrency.get(currency);
            if (amount === undefined) continue;

            amounts.push({
                currency,
                formatted: CurrencyBundle.getFormatted(currency, amount),
                single: amount.toSingle(),
            });
        }
        return amounts;
    }

    estimate() {
        // Reset profiling stats
        this.profilingStats = {
            calculateRevenueTime: 0,
            calculateRevenueCount: 0,
            getNextItemTime: 0,
            getNextItemCount: 0,
            findShopTime: 0,
            findShopCount: 0,
            calcRevFirstLoopTime: 0,
            calcRevSecondLoopTime: 0,
            calcRevDropletLoopTime: 0,
            calcRevChargerTime: 0,
            calcRevOtherTime: 0,
            dropletGetInstanceInfoTime: 0,
            dropletSetUpgradesTime: 0,
            dropletCalculateValueTime: 0,
            dropletApplyFurnacesTime: 0,
        };

        const startClock = this.clock();
        const { progression, unobtained } = this.getProgression();

        const entries = new Array<ProgressionReportEntry>();

        const longestTracker = new Array<{
            itemName: string;
            itemId: string;
            time: OnoeNum;
            timeLabel: string;
            timeSeconds: number;
        }>();

        const limitingCounts: Record<string, number> = {};
        const longThreshold = new OnoeNum(1000);
        let longCount = 0;
        let iteration = 1;
        let runningSimulatedTime = new OnoeNum(0);

        for (const stats of progression) {
            const item = stats.item;
            const timeToObtain = stats.timeToObtain;
            if (item === undefined || timeToObtain === undefined) continue;

            const limiting = stats.limitingCurrency;
            const limitingKey = limiting ?? "None";
            limitingCounts[limitingKey] = (limitingCounts[limitingKey] ?? 0) + 1;

            const isLong = timeToObtain.moreThan(longThreshold);
            if (isLong) {
                longCount++;
            }

            runningSimulatedTime = runningSimulatedTime.add(timeToObtain);

            const difficultyName = item.difficulty?.name ?? "Unknown";

            const entry: ProgressionReportEntry = {
                order: iteration,
                itemId: item.id,
                itemName: item.name,
                difficulty: difficultyName,
                timeToObtainSeconds: math.round(timeToObtain.revert()),
                timeToObtainLabel: timeToObtain.toString(),
                cumulativeTimeSeconds: math.round(runningSimulatedTime.revert()),
                cumulativeTimeLabel: runningSimulatedTime.toString(),
                priceLabel: stats.priceLabel,
                limitingCurrency: limiting,
                limitingCurrencyLabel: limitingKey,
                isLong,
                revenueBreakdown: this.serializeCurrencyBundle(stats.revenue),
            };

            if (item.formula !== undefined && item.formulaResult !== undefined) {
                entry.formulaResult = tostring(item.formulaResult);
            }

            const upgrader = item.findTrait("Upgrader");
            if (upgrader !== undefined && upgrader.mul !== undefined) {
                entry.upgraderDetails = tostring(upgrader.mul);
            }

            entries.push(entry);
            longestTracker.push({
                itemName: item.name,
                itemId: item.id,
                time: timeToObtain,
                timeLabel: entry.timeToObtainLabel,
                timeSeconds: entry.timeToObtainSeconds,
            });

            iteration++;
        }

        const itemCount = entries.size();
        const totalSimulatedTime = runningSimulatedTime;
        const averageTime = itemCount > 0 ? totalSimulatedTime.div(itemCount) : new OnoeNum(0);

        const dtInner = math.floor((this.clock() - startClock) * 100) / 100;

        longestTracker.sort((a, b) => a.time.moreThan(b.time));
        const topLongest = new Array<{
            rank: number;
            itemName: string;
            timeLabel: string;
            timeSeconds: number;
        }>();
        for (let i = 0; i < math.min(10, longestTracker.size()); i++) {
            const entry = longestTracker[i];
            topLongest.push({
                rank: i + 1,
                itemName: entry.itemName,
                timeLabel: entry.timeLabel,
                timeSeconds: entry.timeSeconds,
            });
        }

        const otherTime =
            dtInner -
            this.profilingStats.calculateRevenueTime -
            this.profilingStats.getNextItemTime -
            this.profilingStats.findShopTime;
        const profiling: ProfilingReport = {
            ...this.profilingStats,
            otherOperationsTime: otherTime,
            totalExecutionTime: dtInner,
        };

        const upgradesSimulated = new Array<{ id: string; amount: number }>();
        for (const [id, amount] of this.namedUpgradeService.upgrades) {
            upgradesSimulated.push({ id, amount });
        }

        const resetLayersSimulated = new Array<{
            id: string;
            rewardLabel: string;
            rewardBreakdown: SerializedCurrencyAmount[];
        }>();
        for (const [id, resetLayer] of pairs(RESET_LAYERS)) {
            const reward = this.resetService.getResetReward(resetLayer);
            if (reward === undefined) continue;
            resetLayersSimulated.push({
                id,
                rewardLabel: reward.toString(),
                rewardBreakdown: this.serializeCurrencyBundle(reward),
            });
        }

        const report = {
            generatedAt: DateTime.now().ToIsoDate(),
            runDurationSeconds: dtInner,
            summary: {
                totalItems: itemCount,
                longItems: longCount,
                longItemThresholdSeconds: 1000,
                totalSimulatedTimeSeconds: math.round(totalSimulatedTime.revert()),
                totalSimulatedTimeLabel: totalSimulatedTime.toString(),
                averageTimeSeconds: math.round(averageTime.revert()),
                averageTimeLabel: averageTime.toString(),
                unobtainedItems: unobtained.size(),
                limitingCurrencyCounts: limitingCounts,
            },
            progression: entries,
            unobtained,
            topLongest,
            profiling,
            upgradesSimulated,
            resetLayersSimulated,
        };

        Environment.OriginalG.ProgressEstimated?.(HttpService.JSONEncode(this.buildCompactReport(report)));
        return report;
    }

    private buildCompactReport(report: {
        generatedAt: string;
        runDurationSeconds: number;
        summary: {
            totalItems: number;
            longItems: number;
            longItemThresholdSeconds: number;
            totalSimulatedTimeSeconds: number;
            totalSimulatedTimeLabel: string;
            averageTimeSeconds: number;
            averageTimeLabel: string;
            unobtainedItems: number;
            limitingCurrencyCounts: Record<string, number>;
        };
        progression: ProgressionReportEntry[];
        unobtained: UnobtainedItemEntry[];
        topLongest: Array<{
            rank: number;
            itemName: string;
            timeLabel: string;
            timeSeconds: number;
        }>;
        profiling: ProfilingReport;
        upgradesSimulated: Array<{ id: string; amount: number }>;
        resetLayersSimulated: Array<{
            id: string;
            rewardLabel: string;
            rewardBreakdown: SerializedCurrencyAmount[];
        }>;
    }): Record<string, unknown> {
        const compactSummary = {
            ti: report.summary.totalItems,
            li: report.summary.longItems,
            lt: report.summary.longItemThresholdSeconds,
            ts: report.summary.totalSimulatedTimeSeconds,
            tl: report.summary.totalSimulatedTimeLabel,
            as: report.summary.averageTimeSeconds,
            al: report.summary.averageTimeLabel,
            un: report.summary.unobtainedItems,
            lc: report.summary.limitingCurrencyCounts,
        };

        const compactProgression = report.progression.map((entry) => {
            const compactEntry: Record<string, unknown> = {
                o: entry.order,
                n: entry.itemName,
                d: entry.difficulty,
                ts: entry.timeToObtainSeconds,
                tl: entry.timeToObtainLabel,
                cs: entry.cumulativeTimeSeconds,
                cl: entry.cumulativeTimeLabel,
                ll: entry.limitingCurrencyLabel,
                l: entry.isLong,
                rb: entry.revenueBreakdown.map((amount) => ({
                    c: amount.currency,
                    f: amount.formatted,
                    s: amount.single,
                })),
            };

            if (entry.priceLabel !== undefined) {
                compactEntry.p = entry.priceLabel;
            }

            if (entry.limitingCurrency !== undefined) {
                compactEntry.lc = entry.limitingCurrency;
            }

            if (entry.formulaResult !== undefined) {
                compactEntry.fr = entry.formulaResult;
            }

            if (entry.upgraderDetails !== undefined) {
                compactEntry.ud = entry.upgraderDetails;
            }

            return compactEntry;
        });

        const compactTopLongest = report.topLongest.map((entry) => ({
            r: entry.rank,
            n: entry.itemName,
            l: entry.timeLabel,
            s: entry.timeSeconds,
        }));

        const compactProfiling: Record<string, unknown> = {
            te: report.profiling.totalExecutionTime,
            oo: report.profiling.otherOperationsTime,
            cr: report.profiling.calculateRevenueTime,
            cc: report.profiling.calculateRevenueCount,
            gn: report.profiling.getNextItemTime,
            gc: report.profiling.getNextItemCount,
            fs: report.profiling.findShopTime,
            fc: report.profiling.findShopCount,
            c1: report.profiling.calcRevFirstLoopTime,
            c2: report.profiling.calcRevSecondLoopTime,
            cd: report.profiling.calcRevDropletLoopTime,
            ch: report.profiling.calcRevChargerTime,
            co: report.profiling.calcRevOtherTime,
            di: report.profiling.dropletGetInstanceInfoTime,
            su: report.profiling.dropletSetUpgradesTime,
            cv: report.profiling.dropletCalculateValueTime,
            af: report.profiling.dropletApplyFurnacesTime,
        };

        const compactUpgrades = report.upgradesSimulated.map((entry) => ({
            i: entry.id,
            a: entry.amount,
        }));

        const compactResetLayers = report.resetLayersSimulated.map((entry) => ({
            i: entry.id,
            l: entry.rewardLabel,
            rb: entry.rewardBreakdown.map((amount) => ({
                c: amount.currency,
                f: amount.formatted,
                s: amount.single,
            })),
        }));

        return {
            g: report.generatedAt,
            d: report.runDurationSeconds,
            s: compactSummary,
            p: compactProgression,
            x: report.unobtained.map((entry) => ({
                i: entry.itemId,
                n: entry.itemName,
                d: entry.difficulty,
                r: entry.reason,
            })),
            l: compactTopLongest,
            f: compactProfiling,
            u: compactUpgrades,
            r: compactResetLayers,
        };
    }
}
