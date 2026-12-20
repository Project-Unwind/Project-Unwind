import {
  useCallback,
  useEffect,
  useState
} from "react";

import {
  Download,
  FileCheck2,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  ArrowLeft,
  Vote
} from "lucide-react";

import ExpertReviewVoteForm from "./ExpertReviewVoteForm";

import * as api from
  "../../../services/admin/adminExpertDecision.service";


const APPLICATION_FIELDS = [
  "full_name",
  "contact_email",
  "contact_phone",
  "professional_category",
  "professional_title",
  "specialization",
  "years_of_experience",
  "professional_summary",
  "motivation",
  "country",
  "state",
  "city",
  "languages",
  "professional_details",
  "declaration_accepted",
  "submitted_at"
];

const PROFILE_FIELDS = [
  "display_name",
  "professional_category",
  "professional_title",
  "specialization",
  "professional_summary",
  "biography",
  "years_of_experience",
  "country",
  "state",
  "city",
  "languages",
  "professional_details",
  "submitted_at"
];

const QUALIFICATION_FIELDS = [
  "qualification_type",
  "qualification_name",
  "institution_name",
  "specialization",
  "completion_year",
  "registration_number",
  "issuing_authority",
  "issued_on",
  "expires_on",
  "additional_details"
];

const CREDENTIAL_FIELDS = [
  "credential_type",
  "credential_name",
  "issuing_authority",
  "registration_number",
  "issued_on",
  "expires_on"
];


function formatLabel(value) {
  return String(value ?? "")
    .replaceAll("_", " ")
    .replace(/\b\w/g, character =>
      character.toUpperCase()
    );
}


function formatValue(value) {
  if (value === null || value === undefined || value === "") {
    return "—";
  }

  if (typeof value === "boolean") {
    return value ? "Yes" : "No";
  }

  if (Array.isArray(value)) {
    return value.map(formatValue).join(", ");
  }

  if (typeof value === "object") {
    return Object.entries(value)
      .map(([key, item]) =>
        `${formatLabel(key)}: ${formatValue(item)}`
      )
      .join("\n");
  }

  return String(value);
}


function getError(error) {
  return error?.response?.data?.message ||
    error?.message ||
    "Unable to complete this operation.";
}


function DetailGrid({ data, fields }) {
  return (
    <div className="expert-decision-detail-grid">
      {fields
        .filter(field => data?.[field] != null)
        .map(field => (
          <div
            className="expert-decision-detail"
            key={field}
          >
            <span>{formatLabel(field)}</span>
            <strong>{formatValue(data[field])}</strong>
          </div>
        ))}
    </div>
  );
}


function EvidenceSection({
  title,
  records = [],
  fields
}) {
  return (
    <section className="expert-decision-section">
      <h3>{title} ({records.length})</h3>

      {records.length === 0 ? (
        <p className="expert-decision-muted">
          No records available.
        </p>
      ) : (
        records.map((record, index) => (
          <div
            className="expert-decision-evidence"
            key={
              record.qualification_id ||
              record.credential_id ||
              index
            }
          >
            <DetailGrid
              data={record}
              fields={fields}
            />
          </div>
        ))
      )}
    </section>
  );
}


function VotingProgress({ voting }) {
  if (!voting) return null;

  const round = voting.round || voting;
  const counts = voting.counts || voting;

  const approvals = Number(counts.approvals || 0);

  const required = Number(
    round.required_approvals || 0
  );

  const progress = required
    ? Math.min(100, approvals / required * 100)
    : 0;

  return (
    <section className="expert-decision-section">
      <div className="expert-decision-heading">
        <h3>
          Voting Round {round.round_number}
        </h3>

        <span
          className={
            `admin-decision-status admin-decision-status-${round.status}`
          }
        >
          {formatLabel(round.status)}
        </span>
      </div>

      <div className="admin-decision-progress">
        <div className="admin-decision-progress-top">
          <span>Majority approval</span>
          <strong>{approvals} / {required}</strong>
        </div>

        <div className="admin-decision-progress-track">
          <span style={{ width: `${progress}%` }} />
        </div>
      </div>

      <div className="expert-decision-detail-grid">
        <div className="expert-decision-detail">
          <span>Eligible administrators</span>
          <strong>{round.admin_count_snapshot}</strong>
        </div>

        <div className="expert-decision-detail">
          <span>Approvals</span>
          <strong>{approvals}</strong>
        </div>

        <div className="expert-decision-detail">
          <span>Rejections</span>
          <strong>{counts.rejections || 0}</strong>
        </div>

        <div className="expert-decision-detail">
          <span>Correction requests</span>
          <strong>
            {
              counts.information_requests ??
              counts.changes_requests ??
              0
            }
          </strong>
        </div>
      </div>

      {(voting.currentAdminVote || voting.myVote) && (
        <p className="admin-decision-success">
          <ShieldCheck size={17} />
          Your vote has already been recorded.
        </p>
      )}
    </section>
  );
}


export default function ExpertDecisionPanel({
  type
}) {
  const isApplication = type === "application";

  const title = isApplication
    ? "Expert Applications"
    : "Expert Profiles";

  const [records, setRecords] = useState([]);
  const [selectedId, setSelectedId] = useState(null);

  const [details, setDetails] = useState(null);
  const [evidence, setEvidence] = useState(null);
  const [voting, setVoting] = useState(null);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [page, setPage] = useState(1);

  const PAGE_SIZE = 20;


  // ==========================================
  // LOAD LIST
  // ==========================================

  const loadRecords = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const response = isApplication
        ? await api.getExpertApplications({
  page,
  limit: PAGE_SIZE
})
        : await api.getExpertProfiles({
            page,
            limit: PAGE_SIZE
          });

      const data = response.data;

      const items = Array.isArray(data)
        ? data
        : isApplication
          ? data?.applications
          : data?.profiles;

      if (!Array.isArray(items)) {
        throw new Error(
          "Unexpected expert list response."
        );
      }

      setRecords(items);

    } catch (err) {
      setError(getError(err));
      setRecords([]);

    } finally {
      setLoading(false);
    }
  }, [isApplication, page]);


  useEffect(() => {
    loadRecords();
  }, [loadRecords]);


  // ==========================================
  // LOAD REVIEW DETAILS
  // ==========================================

  async function loadDetails(id) {
    if (isApplication) {
      const [detailResponse, votingResponse] =
        await Promise.all([
          api.getExpertApplication(id),
          api.getApplicationVoting(id)
        ]);

      const data = detailResponse.data;
      const rounds = votingResponse.data;

      if (!Array.isArray(rounds)) {
        throw new Error(
          "Unexpected application voting response."
        );
      }

      const matchingRounds = rounds
        .filter(round =>
          round.revision_id ===
          data.revision?.revision_id
        )
        .sort((a, b) =>
          Number(b.round_number) -
          Number(a.round_number)
        );

      setDetails(data);
      setEvidence(data);

      setVoting(
        matchingRounds.find(
          round => round.status === "pending"
        ) ||
        matchingRounds[0] ||
        null
      );

      return;
    }

    const response =
      await api.getExpertProfile(id);

    const data = response.data;

    const latestRevision = [
      ...(data.revisions || [])
    ].sort((a, b) =>
      Number(b.revision_number) -
      Number(a.revision_number)
    )[0];

    setDetails(data);

    if (!latestRevision?.submitted_at) {
      setEvidence(null);
      setVoting(null);
      return;
    }

    const revisionResponse =
      await api.getExpertProfileRevision(
        id,
        latestRevision.revision_id
      );

    const matchingRounds = [
      ...(data.votingRounds || [])
    ]
      .filter(round =>
        round.revision_id ===
        latestRevision.revision_id
      )
      .sort((a, b) =>
        Number(b.round_number) -
        Number(a.round_number)
      );

    const selectedRound =
      matchingRounds.find(
        round => round.status === "pending"
      ) ||
      matchingRounds[0];

    let votingData = null;

    if (selectedRound) {
      const votingResponse =
        await api.getProfileVoting(
          id,
          selectedRound.round_id
        );

      votingData = votingResponse.data;
    }

    setEvidence(revisionResponse.data);
    setVoting(votingData);
  }


  async function openRecord(id) {
    setSelectedId(id);
    setDetails(null);
    setEvidence(null);
    setVoting(null);
    setError("");
    setSuccess("");
    setBusy(true);

    try {
      await loadDetails(id);

    } catch (err) {
      setError(getError(err));

    } finally {
      setBusy(false);
    }
  }


  // ==========================================
  // REVIEW ACTIONS
  // ==========================================

  async function handleStartReview() {
    if (busy || !selectedId || !evidence?.revision) {
      return;
    }

    setBusy(true);
    setError("");
    setSuccess("");

    try {
      if (isApplication) {
        await api.startApplicationReview(
          selectedId,
          { confirmation: true }
        );
      } else {
        await api.startProfileReview(
          selectedId,
          evidence.revision.revision_id,
          { confirmation: true }
        );
      }

      setSuccess("Review round initialized.");

      await loadDetails(selectedId);

    } catch (err) {
      setError(getError(err));

    } finally {
      setBusy(false);
    }
  }


  async function handleVote(payload) {
    const round = voting?.round || voting;

    if (
      busy ||
      !voting?.canVote ||
      !round?.round_id ||
      round.revision_id !==
        evidence?.revision?.revision_id
    ) {
      return;
    }

    setBusy(true);
    setError("");
    setSuccess("");

    try {
      if (isApplication) {
        await api.submitApplicationVote(
          selectedId,
          round.round_id,
          payload
        );
      } else {
        await api.submitProfileVote(
          selectedId,
          round.round_id,
          payload
        );
      }

      setSuccess("Your vote has been recorded.");

      // Clear stale voting controls immediately.
      setVoting(null);

      await loadDetails(selectedId);

    } catch (err) {
      setError(getError(err));

    } finally {
      setBusy(false);
    }
  }


  // ==========================================
  // PRIVATE DOCUMENTS
  // ==========================================

  async function handleDocumentDownload(document) {
    if (busy || !["pending", "clean"].includes(document.scan_status)) {
      return;
    }

    setBusy(true);
    setError("");

    try {
      const response = isApplication
        ? await api.downloadApplicationDocument(
            document.document_id
          )
        : await api.downloadProfileDocument(
            selectedId,
            evidence.revision.revision_id,
            document.document_id
          );

      api.savePrivateExpertDocument(
        response,
        document.original_filename
      );

    } catch (err) {
      setError(getError(err));

    } finally {
      setBusy(false);
    }
  }


  function closeRecord() {
    setSelectedId(null);
    setDetails(null);
    setEvidence(null);
    setVoting(null);
    setError("");
    setSuccess("");

    loadRecords();
  }


  const round = voting?.round || voting;

  const revision = evidence?.revision;

  const entity = isApplication
    ? details?.application
    : details?.profile;

  const revisionReviewed = (
    details?.reviews || []
  ).some(review =>
    review.revision_id === revision?.revision_id
  );

  const canStartReview =
    Boolean(revision?.submitted_at) &&
    !revisionReviewed &&
    round?.status !== "pending" &&
    (
      isApplication
        ? ["submitted", "under_review"].includes(
            entity?.status
          )
        : ["unpublished", "published"].includes(
            entity?.publication_status
          ) &&
          entity?.onboarding_status === "active"
    );

  const canVote =
    voting?.canVote === true &&
    round?.status === "pending" &&
    round?.revision_id === revision?.revision_id;

  const visibleRecords = records.filter(record => {
    const query = search.trim().toLowerCase();

    return [
      record.full_name,
      record.display_name,
      record.username,
      record.email,
      record.contact_email,
      record.professional_title,
      record.professional_category,
      record.application_id,
      record.profile_id
    ].some(value =>
      String(value || "")
        .toLowerCase()
        .includes(query)
    );
  });


  return (
    <main className="admin-decision-page">
      <div className="admin-decision-container">

        <header className="admin-decision-header">
          <div>
            <span className="admin-decision-eyebrow">
              EXPERT GOVERNANCE
            </span>

            <h1>{title}</h1>

            <p>
              {isApplication
                ? "Review applicants and verify their professional evidence."
                : "Review professional profiles before public listing."}
            </p>
          </div>

          <button
            type="button"
            className="admin-decision-refresh"
            disabled={busy || loading}
            onClick={() =>
              selectedId
                ? openRecord(selectedId)
                : loadRecords()
            }
          >
            <RefreshCw size={16} />
            Refresh
          </button>
        </header>

        {error && (
          <div
            className="admin-decision-error"
            role="alert"
          >
            {error}
          </div>
        )}

        {success && (
          <div
            className="admin-decision-success"
            role="status"
          >
            {success}
          </div>
        )}

        {!selectedId ? (
          <>
            <section className="admin-decision-toolbar">
              <div className="admin-decision-search">
                <input
                  type="search"
                  placeholder="Search loaded records..."
                  value={search}
                  onChange={event =>
                    setSearch(event.target.value)
                  }
                />
              </div>

              <span className="expert-decision-muted">
                {visibleRecords.length} records
              </span>
            </section>

            <section className="admin-decision-panel">

              {loading ? (
                <div className="admin-decision-state">
                  <LoaderCircle
                    size={28}
                    className="admin-decision-spin"
                  />
                  Loading records...
                </div>
              ) : visibleRecords.length === 0 ? (
                <div className="admin-decision-state">
                  <FileCheck2 size={30} />
                  No matching records found.
                </div>
              ) : (
                visibleRecords.map(record => {
                  const id = isApplication
                    ? record.application_id
                    : record.profile_id;

                  const status = isApplication
                    ? record.status
                    : record.publication_status;

                  return (
                    <article
                      key={id}
                      className="admin-decision-card"
                    >
                      <div className="expert-decision-heading">
                        <div>
                          <strong>
                            {
                              record.full_name ||
                              record.display_name ||
                              record.username ||
                              id
                            }
                          </strong>

                          <p className="expert-decision-muted">
                            {
                              record.professional_title ||
                              formatLabel(
                                record.professional_category
                              )
                            }
                          </p>
                        </div>

                        <span
                          className={
                            `admin-decision-status admin-decision-status-${status}`
                          }
                        >
                          {formatLabel(status)}
                        </span>

                        <button
                          type="button"
                          className="admin-decision-refresh"
                          disabled={busy || !id}
                          onClick={() => openRecord(id)}
                        >
                          <FileCheck2 size={15} />
                          Review
                        </button>
                      </div>
                    </article>
                  );
                })
              )}
            </section>

            <div className="expert-decision-pagination">
              <button
                type="button"
                className="admin-decision-refresh"
                disabled={loading || page === 1}
                onClick={() =>
                  setPage(current => current - 1)
                }
              >
                Previous
              </button>

              <span>Page {page}</span>

              <button
                type="button"
                className="admin-decision-refresh"
                disabled={
                  loading ||
                  records.length < PAGE_SIZE
                }
                onClick={() =>
                  setPage(current => current + 1)
                }
              >
                Next
              </button>
            </div>
          </>
        ) : (
          <>
            <button
              type="button"
              className="admin-decision-refresh"
              disabled={busy}
              onClick={closeRecord}
            >
              <ArrowLeft size={16} />
              Back to list
            </button>

            {busy && !details && (
              <div className="admin-decision-state">
                <LoaderCircle
                  size={28}
                  className="admin-decision-spin"
                />
                Loading review...
              </div>
            )}

            {details && (
              <>
                <section className="expert-decision-section">
                  <div className="expert-decision-heading">
                    <h3>
                      {
                        revision?.full_name ||
                        revision?.display_name ||
                        entity?.display_name ||
                        "Expert details"
                      }
                    </h3>

                    <span className="expert-decision-muted">
                      {formatLabel(
                        entity?.status ||
                        entity?.publication_status
                      )}
                    </span>
                  </div>

                  <DetailGrid
                    data={entity}
                    fields={[
                      "application_id",
                      "profile_id",
                      "expert_id",
                      "user_id",
                      "onboarding_status",
                      "publication_status",
                      "status"
                    ]}
                  />
                </section>
{isApplication && details.onboardingWorkflow && (
  <section className="expert-decision-section">
    <h3>Expert Onboarding Status</h3>

    <DetailGrid
      data={details.onboardingWorkflow}
      fields={[
        "status",
        "confirmation_email_status",
        "confirmed_at",
        "scheduled_at",
        "invitation_email_status",
        "attempt_count",
        "completed_at",
        "failure_code"
      ]}
    />

    {details.onboardingWorkflow.failure_code && (
      <p className="admin-decision-error">
        Onboarding requires administrator attention.
      </p>
    )}
  </section>
)}
                {!revision ? (
                  <section className="expert-decision-section">
                    <p className="expert-decision-muted">
                      No submitted revision is currently
                      available for review.
                    </p>
                  </section>
                ) : (
                  <>
                    <section className="expert-decision-section">
                      <h3>
                        Submitted Revision{" "}
                        {revision.revision_number}
                      </h3>

                      <DetailGrid
                        data={revision}
                        fields={
                          isApplication
                            ? APPLICATION_FIELDS
                            : PROFILE_FIELDS
                        }
                      />
                    </section>

                    <EvidenceSection
                      title="Qualifications"
                      records={evidence.qualifications}
                      fields={QUALIFICATION_FIELDS}
                    />

                    {!isApplication && (
                      <EvidenceSection
                        title="Professional Credentials"
                        records={evidence.credentials}
                        fields={CREDENTIAL_FIELDS}
                      />
                    )}

                    <section className="expert-decision-section">
                      <h3>
                        Verification Documents (
                        {evidence.documents?.length || 0})
                      </h3>

                      {(evidence.documents || []).map(document => (
                        <div
                          className="expert-decision-document"
                          key={document.document_id}
                        >
                          <FileCheck2 size={20} />

                          <div>
                            <strong>
                              {document.original_filename}
                            </strong>

                            <p className="expert-decision-muted">
                              {formatLabel(document.document_type)}
                              {" · "}
                              {["pending", "clean"].includes(document.scan_status)
    ? "Available for manual review"
    : "Document unavailable"}
                            </p>

                            <small>
                              {
                                document.qualification_id ||
                                document.credential_id ||
                                "General evidence"
                              }
                            </small>
                          </div>

                          <button
                            type="button"
                            className="admin-decision-refresh"
                            disabled={
                              busy ||
                              !["pending", "clean"].includes(document.scan_status)
                            }
                            onClick={() =>
                              handleDocumentDownload(document)
                            }
                          >
                            <Download size={15} />
                            Download
                          </button>
                        </div>
                      ))}

                      {!evidence.documents?.length && (
                        <p className="expert-decision-muted">
                          No documents available.
                        </p>
                      )}
                    </section>

                    {!isApplication &&
                      evidence.readiness?.ready === false && (
                        <div className="admin-decision-error">
                          This revision does not currently
                          satisfy publication requirements.
                        </div>
                      )}

                    <VotingProgress voting={voting} />

                    {canStartReview && (
                      <button
                        type="button"
                        className="expert-review-submit"
                        disabled={busy}
                        onClick={handleStartReview}
                      >
                        <Vote size={17} />
                        Start Review Round
                      </button>
                    )}

                    {canVote && (
                      <ExpertReviewVoteForm
                        key={
                          `${round.round_id}:${round.revision_hash}`
                        }
                        type={type}
                        revisionHash={round.revision_hash}
                        onVote={handleVote}
                        busy={busy}
                      />
                    )}

                    {round?.status === "pending" &&
                      !canVote &&
                      !voting?.myVote &&
                      !voting?.currentAdminVote && (
                        <p className="expert-decision-muted">
                          You cannot vote in this round.
                        </p>
                      )}
                  </>
                )}

                <section className="expert-decision-section">
                  <h3>Previous Review Decisions</h3>

                  {(details.reviews || []).length === 0 ? (
                    <p className="expert-decision-muted">
                      No finalized reviews yet.
                    </p>
                  ) : (
                    details.reviews.map(review => (
                      <div
                        className="expert-decision-evidence"
                        key={review.review_id}
                      >
                        <DetailGrid
                          data={review}
                          fields={[
                            "decision",
                            "revision_id",
                            "created_at",
                            "applicant_feedback",
                            "expert_feedback",
                            "internal_notes"
                          ]}
                        />
                      </div>
                    ))
                  )}
                </section>
              </>
            )}
          </>
        )}
      </div>
    </main>
  );
}