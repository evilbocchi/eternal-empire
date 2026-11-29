import { BrickColor, Color3 } from "../runtime/datatypes";

const NAME_COLORS = [
    new Color3(253 / 255, 41 / 255, 67 / 255),
    new Color3(1 / 255, 162 / 255, 255 / 255),
    new Color3(2 / 255, 184 / 255, 87 / 255),
    new BrickColor("Bright violet").Color,
    new BrickColor("Bright orange").Color,
    new BrickColor("Bright yellow").Color,
    new BrickColor("Light reddish violet").Color,
    new BrickColor("Brick yellow").Color,
];

export function GetNameValue(pName: string) {
    let value = 0;
    const len = pName.length;
    for (let index = 1; index < len; index++) {
        let cValue = pName.charCodeAt(index - 1);
        let reverseIndex = len - index + 1;
        if (len % 2 === 1) reverseIndex -= 1;
        if (reverseIndex % 4 >= 2) cValue = -cValue;
        value += cValue;
    }
    return value;
}

export const color_offset = 0;

export default function ComputeNameColor(pName: string) {
    const n = NAME_COLORS.length;
    return NAME_COLORS[(((GetNameValue(pName) + color_offset) % n) + n) % n];
}
