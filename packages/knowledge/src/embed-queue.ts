/** Takes the next request off the queue: the oldest query, else the oldest passage batch. */
export function nextRequest<T extends { kind: 'query' | 'passage' }>(queue: T[]): T | undefined {
  const i = queue.findIndex((r) => r.kind === 'query');
  return queue.splice(i >= 0 ? i : 0, 1)[0];
}
