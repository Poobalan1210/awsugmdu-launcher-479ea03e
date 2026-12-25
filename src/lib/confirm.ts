export interface ConfirmOptions {
  title: string;
  description?: string;
  /** Label of the button that goes ahead. */
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button, for deletes and other changes that lose data. */
  destructive?: boolean;
}

export type ConfirmRequest = ConfirmOptions & { resolve: (confirmed: boolean) => void };

let show: ((request: ConfirmRequest) => void) | null = null;

/** Used by ConfirmHost to receive requests. */
export function registerConfirmHost(handler: ((request: ConfirmRequest) => void) | null) {
  show = handler;
}

/**
 * Ask before going ahead. Resolves true when confirmed, false when cancelled
 * or dismissed. Replaces the browser's own confirm() popup.
 */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  const handler = show;
  if (!handler) return Promise.resolve(false);
  return new Promise((resolve) => handler({ ...options, resolve }));
}
