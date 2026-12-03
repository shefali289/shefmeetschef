"use client";
import Link from "next/link";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import { errorText, field, primaryButton, secondaryButton } from "@/components/cookbook/styles";
import { CONFIRM_PHRASE } from "@/lib/account-confirm";
import { deleteAccountAction, type DeleteAccountState } from "./actions";

/** "Delete my account", confirmed inline by typing the phrase. No browser dialog. */
export default function DeleteAccountForm() {
  const [state, formAction, pending] = useActionState<DeleteAccountState, FormData>(deleteAccountAction, {});
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState("");
  const openRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  /** Return focus to "Delete my account" only when Cancel closed the confirmation. */
  const returnFocus = useRef(false);
  const fieldId = useId();

  useEffect(() => {
    if (asking) headingRef.current?.focus();
    else if (returnFocus.current) openRef.current?.focus();
    returnFocus.current = false;
  }, [asking]);

  function cancel() {
    returnFocus.current = true;
    setTyped("");
    setAsking(false);
  }

  return (
    <div className="space-y-3">
      {asking ? (
        <form action={formAction} className="space-y-3 rounded-2xl bg-blush-light p-4">
          <h3 ref={headingRef} tabIndex={-1} className="text-xl font-extrabold focus-visible:outline-3 focus-visible:outline-copper">
            Delete your account for good?
          </h3>
          <p>
            Your profile, saves, folders, outside reels, remixes and photos will be deleted. This can&rsquo;t be
            undone.
          </p>
          <div>
            <label htmlFor={fieldId} className="block font-semibold">
              Type &ldquo;{CONFIRM_PHRASE}&rdquo; to confirm
            </label>
            <input
              id={fieldId}
              name="confirmation"
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              className={`${field} mt-1`}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={typed !== CONFIRM_PHRASE || pending} className={`${primaryButton} disabled:cursor-not-allowed disabled:opacity-60`}>
              {pending ? "Deleting…" : "Permanently delete my account"}
            </button>
            <button type="button" onClick={cancel} className={secondaryButton}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button ref={openRef} type="button" onClick={() => setAsking(true)} className={secondaryButton}>
          Delete my account
        </button>
      )}
      {state.error && (
        <p role="alert" className={errorText}>
          {state.error}
          {state.contact && (
            <>
              {" "}
              <Link href="/contact" className="underline underline-offset-2 focus-visible:outline-3 focus-visible:outline-copper">
                Contact Shef
              </Link>
            </>
          )}
        </p>
      )}
    </div>
  );
}
