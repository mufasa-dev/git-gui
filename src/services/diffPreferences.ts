import { createSignal } from "solid-js";

export type DiffLayout = "unified" | "split";

const LAYOUT_KEY = "diff.layout";
const WHITESPACE_KEY = "diff.ignoreWhitespace";

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* preferência só de conveniência */
  }
};

// Uma preferência só para todas as telas com diff.
const [diffLayout, setLayout] = createSignal<DiffLayout>(read(LAYOUT_KEY) === "split" ? "split" : "unified");
const [ignoreWhitespace, setWhitespace] = createSignal(read(WHITESPACE_KEY) === "1");

export { diffLayout, ignoreWhitespace };

export function setDiffLayout(value: DiffLayout) {
  setLayout(value);
  write(LAYOUT_KEY, value);
}

export function setIgnoreWhitespace(value: boolean) {
  setWhitespace(value);
  write(WHITESPACE_KEY, value ? "1" : "0");
}
