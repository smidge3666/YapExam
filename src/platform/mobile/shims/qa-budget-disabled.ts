// Desktop campaign accounting is not available in the mobile runtime.
export const qaBudgetEnabled = () => false;
export function qaBudgetFetch(_role: string, _providerId: string, _modelId: string,
  fetcher: typeof fetch, input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> {
  return fetcher(input, init);
}
