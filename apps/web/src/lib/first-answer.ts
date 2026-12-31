export function waitsForFirstAnswer(query: { isLoading: boolean; isFetched: boolean }): boolean {
  return query.isLoading && !query.isFetched;
}
