function score(query: string, candidate: string) {
    query = query.toLowerCase();
    candidate = candidate.toLowerCase();
    if (candidate === query) return 1000;
    if (candidate.startsWith(query)) return 500 - candidate.length;
    if (candidate.includes(query)) return 250 - candidate.length;
    let qi = 0;
    for (const ch of candidate) if (ch === query[qi]) qi++;
    return qi === query.length ? 100 - candidate.length : -Infinity;
}

export const FuzzySearch = {
    Sorting: {
        FuzzyScore(candidates: string[], query: string) {
            return candidates
                .map((c) => [score(query, c), c] as [number, string])
                .filter(([s]) => s > -Infinity)
                .sort((a, b) => b[0] - a[0]);
        },
    },
};
export default FuzzySearch;
