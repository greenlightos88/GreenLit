import { Link } from "@tanstack/react-router";
import { message } from "@/writing/sync";

/** Shown instead of a page that could not open. Says what happened and leaves a way out. */
export function Trouble({ error, reset }: { error?: unknown; reset?: () => void }) {
  return (
    <div className="gl"><main className="trouble">
      <h1>{error ? "This could not be opened" : "There is nothing here"}</h1>
      <p>{error ? message(error) : "The link may be old, or the page may have moved."} Your saved work is not affected.</p>
      <p className="g-actions">{reset ? <button type="button" className="g-button" onClick={reset}>Try again</button> : null}<Link to="/" className="g-button main">All projects</Link></p>
    </main></div>
  );
}
