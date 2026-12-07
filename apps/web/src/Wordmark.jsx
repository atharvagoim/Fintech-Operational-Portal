// The brand as pure type: no icon. Colours follow the surface it sits on.
export default function Wordmark() {
  return (
    <div className="wordmark" aria-label="Vexa Fintech">
      <b aria-hidden="true">vexa<i>.</i></b>
      <span aria-hidden="true">fintech</span>
    </div>
  );
}
