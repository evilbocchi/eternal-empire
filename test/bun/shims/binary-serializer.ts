export const DataType = {};
export function createBinarySerializer() {
    return {
        serialize: (value: unknown) => ({ buffer: value, blobs: [] }),
        deserialize: (buffer: unknown) => buffer,
    };
}
