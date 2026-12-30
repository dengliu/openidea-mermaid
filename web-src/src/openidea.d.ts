/** OpenIDEA iframe bridge (`window.openidea`), injected before plugin scripts. */
export interface OpenideaTheme {
  dark: boolean;
  vars: Readonly<Record<string, string>>;
}

export interface OpenideaDocumentState {
  version: number;
  text: string;
}

export interface OpenideaTextEdit {
  from: number;
  to: number;
  insert: string;
}

export interface OpenideaBridge {
  postMessage(text: string): void;
  onMessage(fn: (text: string) => void): void;
  readonly theme: OpenideaTheme | null;
  onThemeChange(fn: (theme: OpenideaTheme) => void): void;
  dialog?: {
    close(): void;
    resize?(width: number, height: number): void;
  };
  document?: {
    get(): Promise<OpenideaDocumentState & { readOnly: boolean; name: string }>;
    onChange(fn: (state: OpenideaDocumentState) => void): void;
    edit(version: number, edits: OpenideaTextEdit[]): Promise<{ version: number }>;
    replace(version: number, text: string): Promise<{ version: number }>;
  };
}

declare global {
  interface Window {
    openidea?: OpenideaBridge;
  }
}
