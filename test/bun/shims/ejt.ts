import fs from "node:fs";
import path from "node:path";
import { Color3 } from "../runtime/datatypes";

class Difficulty {
    static readonly DIFFICULTIES = new Map<string, Difficulty>();
    name?: string;
    description?: string;
    class?: number;
    visualRating?: string;
    layoutRating?: number;
    color?: Color3;
    image?: string;

    constructor(readonly id: string) {
        Difficulty.DIFFICULTIES.set(id, this);
    }
    static get(id: string) {
        return Difficulty.DIFFICULTIES.get(id);
    }
    setName(name: string) {
        this.name = name;
        return this;
    }
    setDescription(description: string) {
        this.description = description;
        return this;
    }
    setClass(difficultyClass: number) {
        this.class = difficultyClass;
        return this;
    }
    setVisualRating(visualRating: string) {
        this.visualRating = visualRating;
        return this;
    }
    setLayoutRating(layoutRating: number) {
        this.layoutRating = layoutRating;
        return this;
    }
    setColor(color: Color3) {
        this.color = color;
        return this;
    }
    setImage(image: string) {
        this.image = image;
        return this;
    }
}

const sourcePath = path.join(import.meta.dir, "..", "..", "..", "node_modules", "@rbxts", "ejt", "out", "init.luau");
const source = fs.readFileSync(sourcePath, "utf8");
const definition = /^\tDifficulty\.(\w+) = (Difficulty\.new\(.*)$/;
const statics = Difficulty as unknown as Record<string, Difficulty>;

for (const line of source.split("\n")) {
    const m = definition.exec(line);
    if (!m) continue;
    const js = m[2]
        .replace(/\[\[([\s\S]*?)\]\]/g, (_all, content: string) => JSON.stringify(content))
        .replace(/^Difficulty\.new\(/, "new Difficulty(")
        .replace(/\):(set[A-Z]\w*)\(/g, ").$1(");
    statics[m[1]] = new Function("Difficulty", "Color3", `return ${js};`)(Difficulty, Color3) as Difficulty;
}

export default Difficulty;
