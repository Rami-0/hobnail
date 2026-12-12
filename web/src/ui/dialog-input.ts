type Input = { type?: string; value: string; checked?: boolean; isConnected: boolean };

const valueOf = (input: Input): string =>
  input.type === "checkbox" || input.type === "radio" ? String(input.checked) : input.value;

/** Search and hidden fields carry no edits to save. Disabled fields may
 * still contain edits while an asynchronous submission is in progress. */
export function rememberInputs(root: Pick<HTMLElement, "querySelectorAll">) {
  return new Map([...root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
    '.dlg-b input:not([type=search]):not([type=hidden]),.dlg-b textarea,.dlg-b select',
  )].map((input) => [input, valueOf(input)]));
}

/** Ignore removed fields, and let reverting every field close without a prompt. */
export function inputChanged(inputs: ReadonlyMap<Input, string>): boolean {
  return [...inputs].some(([input, original]) => input.isConnected && valueOf(input) !== original);
}
