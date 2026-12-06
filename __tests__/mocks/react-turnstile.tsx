// Test stub for @marsidev/react-turnstile.
// The real widget loads a script from challenges.cloudflare.com, which never
// runs in jsdom, so onSuccess would never fire and the submit button would
// stay disabled. This stub renders buttons that tests click to simulate each
// outcome, and exposes a spy-able reset() through the ref.
import { forwardRef, useImperativeHandle } from "react";
import { vi } from "vitest";

export const TURNSTILE_TEST_TOKEN = "test-turnstile-token";
export const resetSpy = vi.fn();

type TurnstileStubProps = {
  onSuccess?: (token: string) => void;
  onExpire?: () => void;
  onError?: (code: string) => void;
  onUnsupported?: () => void;
  onTimeout?: () => void;
  onBeforeInteractive?: () => void;
  scriptOptions?: { onError?: () => void };
};

export const Turnstile = forwardRef<{ reset: () => void }, TurnstileStubProps>(
  (props, ref) => {
    useImperativeHandle(ref, () => ({ reset: resetSpy }));
    return (
      <div>
        <button
          type="button"
          onClick={() => props.onSuccess?.(TURNSTILE_TEST_TOKEN)}
        >
          Simulate bot check pass
        </button>
        <button type="button" onClick={() => props.onExpire?.()}>
          Simulate bot check expiry
        </button>
        <button type="button" onClick={() => props.onError?.("110200")}>
          Simulate bot check error
        </button>
        <button type="button" onClick={() => props.scriptOptions?.onError?.()}>
          Simulate script load failure
        </button>
        <button type="button" onClick={() => props.onBeforeInteractive?.()}>
          Simulate interactive check shown
        </button>
      </div>
    );
  }
);
Turnstile.displayName = "Turnstile";

export type TurnstileInstance = { reset: () => void };
