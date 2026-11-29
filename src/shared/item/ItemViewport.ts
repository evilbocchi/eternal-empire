//!native

/**
 * @fileoverview Script for rendering item viewports in UI slots.
 *
 * Handles:
 * - Loading and displaying 3D item models in ViewportFrames for inventory/shop UI.
 * - Dynamic camera positioning and zoom effects on hover.
 * - Coloring item descriptions based on currency.
 * - Efficiently manages per-item viewport state and animation.
 *
 * @since 1.0.0
 */

import { RefObject, useEffect } from "@rbxts/react";
import { RunService } from "@rbxts/services";
import { IS_EDIT, IS_SERVER } from "shared/Context";
import eat from "shared/hamster/eat";
import { ITEM_MODELS } from "shared/item/ItemModels";

/**
 * Represents a running viewport instance for an item slot.
 */
type RunningViewport = {
    viewportFrame: ViewportFrame;
    cleanup: () => void;
    delta: number;
    isTweening: boolean;
    zoom: number;
    /**
     * Rotates the camera around the item model.
     * @param dt Delta time since last frame.
     * @param care Whether to update regardless of hover/tween state.
     * @param offset Optional CFrame offset.
     */
    rotateCamera(dt: number, care: boolean, offset?: CFrame): void;
};

const KEY = "ItemViewport";
const VIEWPORT_WORLD_POSITION = new CFrame(0, -500, 0);

namespace ItemViewport {
    let enabled = true;
    export const runningViewports = new Array<RunningViewport>();
    const framingPerItem = new Map<string, [Vector3, number]>();

    export function disable() {
        enabled = false;
    }

    /**
     * Clears all running viewports.
     * Used for cleanup during tests and story reloads.
     * Keeps the cached framing for item models.
     */
    export function cleanup() {
        RunService.UnbindFromRenderStep(KEY);
        for (const rv of runningViewports) {
            rv.cleanup();
        }
        runningViewports.clear();
    }

    // Animate all running item slot viewports each frame
    if (!IS_SERVER || IS_EDIT) {
        RunService.BindToRenderStep(KEY, 0, (dt) => {
            for (const rv of runningViewports) {
                const isHovering = rv.delta > 0;
                if (isHovering && rv.zoom < 1) {
                    rv.zoom = math.min(1, rv.zoom + dt * ((1 - rv.zoom) * 7 + 1));
                    rv.isTweening = true;
                } else if (!isHovering && rv.zoom > 0) {
                    rv.zoom = math.max(0, rv.zoom - dt * (rv.zoom * 7 + 1));
                    rv.isTweening = true;
                } else {
                    rv.zoom = isHovering ? 1 : 0;
                    rv.isTweening = false;
                }
                rv.rotateCamera(dt, true);
            }
        });
    }
    eat(cleanup);

    /**
     * Handles loading and displaying an item model in a ViewportFrame.
     * Sets up camera, model, and hover/tween logic.
     * @param viewportFrame The ViewportFrame to load the item into.
     * @param itemId The ID of the item to display.
     */
    export function loadItemIntoViewport(viewportFrame: ViewportFrame, itemId: string) {
        if (!enabled) return;

        viewportFrame.ClearAllChildren();

        const sourceModel = ITEM_MODELS.get(itemId);
        if (sourceModel === undefined) return;

        // Calculate framing only for items that are shown in a viewport.
        let framing = framingPerItem.get(itemId);
        if (framing === undefined) {
            const hitbox = sourceModel.PrimaryPart;
            let bounds: CFrame;
            let size: Vector3;
            if (hitbox !== undefined && hitbox.HasTag("Bounding")) {
                bounds = hitbox.CFrame;
                size = hitbox.Size;
            } else {
                [bounds, size] = sourceModel.GetBoundingBox();
            }
            framing = [
                bounds.Position.sub(sourceModel.GetPivot().Position),
                math.max(size.X, size.Y, size.Z) * 0.8 + 1,
            ];
            framingPerItem.set(itemId, framing);
        }
        const [adjust, rel] = framing;

        const camera = new Camera();
        camera.CameraType = Enum.CameraType.Scriptable;
        viewportFrame.CurrentCamera = camera;

        const model = sourceModel.Clone();
        const cframe = VIEWPORT_WORLD_POSITION;
        model.TranslateBy(cframe.Position.sub(model.GetPivot().Position));
        const pos = cframe.add(adjust);
        let currentAngle = 220;
        const parent = viewportFrame.Parent as GuiObject;

        const mouseEnterConnection = viewportFrame.MouseEnter.Connect(() => (runningViewport.delta = 0.5));
        const mouseLeaveConnection = viewportFrame.MouseLeave.Connect(() => (runningViewport.delta = 0));

        const cleanup = () => {
            runningViewports.remove(runningViewports.indexOf(runningViewport));
            mouseEnterConnection.Disconnect();
            mouseLeaveConnection.Disconnect();
            viewportFrame.ClearAllChildren();
            destroyConnection.Disconnect();
        };

        const destroyConnection = viewportFrame.Destroying.Connect(cleanup);

        const runningViewport: RunningViewport = {
            viewportFrame,
            cleanup,
            isTweening: false,
            delta: 0,
            zoom: 0,
            rotateCamera(dt: number, care: boolean) {
                if (
                    care === true &&
                    this.isTweening === false &&
                    (this.delta === 0 || viewportFrame.Visible === false || parent.Visible === false)
                ) {
                    return;
                }
                camera.Focus = pos;
                const angleRad = math.rad(currentAngle);
                const offset = CFrame.Angles(0, angleRad, 0).mul(new CFrame(0, 3, rel - this.zoom));
                const newCFrame = CFrame.lookAt(pos.mul(offset).Position, pos.Position);
                if (camera.CFrame !== newCFrame) {
                    camera.CFrame = newCFrame;
                    currentAngle += this.delta * 60 * dt;
                }
            },
        };
        runningViewports.push(runningViewport);

        runningViewport.rotateCamera(0, false);
        camera.Parent = viewportFrame;
        model.Parent = viewportFrame;
    }
}

export default ItemViewport;

/**
 * Hook to load an item into a viewport frame.
 * @param viewportRef The reference to the viewport frame.
 * @param itemId The ID of the item to load.
 */
export function useItemViewport(viewportRef: RefObject<ViewportFrame>, itemId: string) {
    useEffect(() => {
        const viewport = viewportRef.current;
        if (!viewport) return;
        ItemViewport.loadItemIntoViewport(viewport, itemId);
    }, [itemId]);
}
