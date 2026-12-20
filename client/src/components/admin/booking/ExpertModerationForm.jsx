import {
  useCallback,
  useEffect,
  useState
} from "react";

import {
  ShieldAlert,
  RefreshCw
} from "lucide-react";

import {
  getExpertProfiles
} from "../../../services/admin/adminExpertDecision.service";

import {
  createExpertModerationProposal
} from "../../../services/admin/adminModerationDecision.service";


export default function ExpertModerationForm({
  onCreated
}) {
  const [experts, setExperts] = useState([]);
  const [expertId, setExpertId] = useState("");

  const [actionType, setActionType] =
    useState("expert_suspension");

  const [durationMinutes, setDurationMinutes] =
    useState("1440");

  const [reason, setReason] = useState("");
  const [confirmation, setConfirmation] = useState(false);

  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");


  const loadExperts = useCallback(async () => {
    setLoading(true);
    setError("");
    setExpertId("");
    setConfirmation(false);

    try {
      const response = await getExpertProfiles({
        page,
        limit: 50,
        ...(search.trim()
          ? { search: search.trim() }
          : {})
      });

      const data = response.data;

      if (!Array.isArray(data?.profiles)) {
        throw new Error("Unexpected expert list response.");
      }

      setExperts(
        data.profiles.filter(expert =>
          ["active", "suspended"].includes(
            expert.onboarding_status
          )
        )
      );

      setTotalPages(
        data.pagination?.totalPages || 1
      );

    } catch (err) {
      setExperts([]);

      setError(
        err?.response?.data?.message ||
        err.message ||
        "Unable to load experts."
      );

    } finally {
      setLoading(false);
    }
  }, [page, search]);


  useEffect(() => {
    const timer = setTimeout(loadExperts, 350);

    return () => clearTimeout(timer);
  }, [loadExperts]);


  const selectedExpert = experts.find(
    expert => expert.expert_id === expertId
  );

  const duration = Number(durationMinutes);

  const validDuration =
    actionType !== "expert_suspension" ||
    (
      Number.isInteger(duration) &&
      duration >= 1 &&
      duration <= 525600
    );

  const canSubmit =
    Boolean(selectedExpert) &&
    reason.trim().length > 0 &&
    reason.trim().length <= 2000 &&
    confirmation &&
    validDuration &&
    !busy &&
    !loading;


  async function handleSubmit(event) {
    event.preventDefault();

    if (!canSubmit) return;

    setBusy(true);
    setError("");
    setSuccess("");

    try {
      await createExpertModerationProposal(
        expertId,
        {
          actionType,
          reason: reason.trim(),
          durationMinutes: duration
        }
      );

      setSuccess(
        "Proposal created. Administrator majority approval is required."
      );

      setReason("");
      setConfirmation(false);

      onCreated?.();

    } catch (err) {
      setError(
        err?.response?.data?.message ||
        err.message ||
        "Unable to create proposal."
      );

    } finally {
      setBusy(false);
    }
  }


  return (
    <section className="expert-decision-section">

      <div className="expert-decision-heading">
        <h3>
          <ShieldAlert size={17} />
          {" "}Create Expert Moderation Proposal
        </h3>

        <button
          type="button"
          className="admin-decision-refresh"
          disabled={loading || busy}
          onClick={loadExperts}
        >
          <RefreshCw size={15} />
          Refresh
        </button>
      </div>

      <p className="expert-decision-muted">
        These restrictions affect expert membership only.
        The regular Unwind account remains unchanged.
      </p>

      {error && (
        <div className="admin-decision-error" role="alert">
          {error}
        </div>
      )}

      {success && (
        <div className="admin-decision-success" role="status">
          {success}
        </div>
      )}

      <form
        className="expert-moderation-form"
        onSubmit={handleSubmit}
      >
        <label>
          Search experts

          <input
            type="search"
            value={search}
            maxLength={150}
            disabled={busy}
            placeholder="Name or professional title"
            onChange={event => {
              setSearch(event.target.value);
              setPage(1);
              setExpertId("");
              setConfirmation(false);
            }}
          />
        </label>

        <label>
          Select expert

          <select
            value={expertId}
            disabled={loading || busy}
            required
            onChange={event => {
              setExpertId(event.target.value);
              setConfirmation(false);
            }}
          >
            <option value="">
              {loading
                ? "Loading experts..."
                : "Select an expert"}
            </option>

            {experts.map(expert => (
              <option
                key={expert.expert_id}
                value={expert.expert_id}
              >
                {expert.display_name}
                {" — "}
                {expert.onboarding_status}
              </option>
            ))}
          </select>
        </label>

        <div className="expert-decision-pagination">
          <button
            type="button"
            className="admin-decision-refresh"
            disabled={page <= 1 || loading || busy}
            onClick={() =>
              setPage(current => current - 1)
            }
          >
            Previous
          </button>

          <span>
            Page {page} of {totalPages}
          </span>

          <button
            type="button"
            className="admin-decision-refresh"
            disabled={
              page >= totalPages || loading || busy
            }
            onClick={() =>
              setPage(current => current + 1)
            }
          >
            Next
          </button>
        </div>

        {selectedExpert && (
          <div className="expert-decision-detail-grid">

            <div className="expert-decision-detail">
              <span>Membership status</span>
              <strong>
                {selectedExpert.onboarding_status}
              </strong>
            </div>

            <div className="expert-decision-detail">
              <span>Public listing</span>
              <strong>
                {selectedExpert.is_listed
                  ? "Visible"
                  : "Not listed"}
              </strong>
            </div>

          </div>
        )}

        <label>
          Proposed action

          <select
            value={actionType}
            disabled={busy}
            onChange={event => {
              setActionType(event.target.value);
              setConfirmation(false);
            }}
          >
            <option value="expert_suspension">
              Temporary Expert Suspension
            </option>

            <option value="expert_ban">
              Expert Ban
            </option>

            <option value="expert_reinstatement">
              Expert Reinstatement
            </option>
          </select>
        </label>

        {actionType === "expert_suspension" && (
          <label>
            Suspension duration

            <select
              value={durationMinutes}
              disabled={busy}
              onChange={event => {
                setDurationMinutes(event.target.value);
                setConfirmation(false);
              }}
            >
              <option value="60">1 hour</option>
              <option value="1440">24 hours</option>
              <option value="4320">3 days</option>
              <option value="10080">7 days</option>
              <option value="20160">14 days</option>
              <option value="43200">30 days</option>
              <option value="129600">90 days</option>
              <option value="525600">365 days</option>
            </select>
          </label>
        )}

        <label>
          Reason

          <textarea
            value={reason}
            disabled={busy}
            required
            maxLength={2000}
            rows={4}
            placeholder="Explain why this action is required..."
            onChange={event => {
              setReason(event.target.value);
              setConfirmation(false);
            }}
          />
        </label>

        <small className="expert-decision-muted">
          {reason.length} / 2000 characters
        </small>

        <label className="expert-moderation-confirmation">
          <input
            type="checkbox"
            checked={confirmation}
            disabled={busy}
            onChange={event =>
              setConfirmation(event.target.checked)
            }
          />

          I confirm that this proposal is justified
          and requires administrator majority approval.
        </label>

        <button
          type="submit"
          className="expert-review-submit"
          disabled={!canSubmit}
        >
          {busy
            ? "Creating proposal..."
            : "Create Moderation Proposal"}
        </button>

      </form>
    </section>
  );
}