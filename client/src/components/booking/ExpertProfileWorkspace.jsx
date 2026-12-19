import {
  useEffect,
  useState
} from "react";

import {
  UserRound,
  Save,
  Plus,
  Trash2,
  FileCheck2,
  Download,
  RefreshCw,
  Upload,
  Send
} from "lucide-react";

import * as api
  from "../../services/booking/expertProfile.service";

const CATEGORIES = [
  "psychiatrist",
  "clinical_psychologist",
  "counselling_psychologist",
  "mental_health_counsellor",
  "psychotherapist",
  "wellness_coach",
  "other"
];

const QUALIFICATION_TYPES = [
  "degree",
  "diploma",
  "certification",
  "training",
  "other"
];

const CREDENTIAL_TYPES = [
  "professional_registration",
  "professional_license",
  "certification",
  "other"
];

const DOCUMENT_TYPES = [
  "degree_certificate",
  "diploma_certificate",
  "professional_license",
  "registration_certificate",
  "experience_certificate",
  "training_certificate",
  "other"
];

const DECLARATIONS = [
  "I confirm that I am submitting this profile for review.",
  "My professional information is accurate.",
  "My qualifications and credentials are authentic.",
  "I consent to publication of my approved professional profile."
];

const EMPTY_QUALIFICATION = {
  qualificationType: "degree",
  qualificationName: "",
  institutionName: "",
  specialization: "",
  completionYear: ""
};

const EMPTY_CREDENTIAL = {
  credentialType: "professional_registration",
  credentialName: "",
  issuingAuthority: "",
  registrationNumber: "",
  issuedOn: "",
  expiresOn: ""
};

const formatLabel = value =>
  String(value || "").replaceAll("_", " ");

const splitValues = value =>
  [...new Set(
    value.split(",")
      .map(item => item.trim())
      .filter(Boolean)
  )];

const optionalText = value =>
  value?.trim() || null;

function createInformationForm(revision) {
  const details =
    revision.professional_details || {};

  return {
    displayName: revision.display_name || "",
    professionalCategory:
      revision.professional_category || "other",
    professionalTitle:
      revision.professional_title || "",
    specialization: revision.specialization || "",
    professionalSummary:
      revision.professional_summary || "",
    biography: revision.biography || "",
    yearsOfExperience:
      revision.years_of_experience ?? 0,
    country: revision.country || "",
    state: revision.state || "",
    city: revision.city || "",
    languages:
      (revision.languages || []).join(", "),
    therapeuticApproaches:
      (details.therapeuticApproaches || []).join(", "),
    areasOfFocus:
      (details.areasOfFocus || []).join(", "),
    professionalMemberships:
      (details.professionalMemberships || []).join(", "),
    awardsAndRecognitions:
      (details.awardsAndRecognitions || []).join(", "),
    professionalPhilosophy:
      details.professionalPhilosophy || ""
  };
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  options,
  multiline = false,
  ...props
}) {
  return (
    <label>
      {label}

      {options ? (
        <select
          value={value}
          onChange={event =>
            onChange(event.target.value)
          }
          {...props}
        >
          {options.map(option => (
            <option key={option} value={option}>
              {formatLabel(option)}
            </option>
          ))}
        </select>
      ) : multiline ? (
        <textarea
          value={value}
          onChange={event =>
            onChange(event.target.value)
          }
          rows={4}
          {...props}
        />
      ) : (
        <input
          type={type}
          value={value}
          onChange={event =>
            onChange(event.target.value)
          }
          {...props}
        />
      )}
    </label>
  );
}

export default function ExpertProfileWorkspace({
  onProfileChanged
}) {
  const [data, setData] = useState(null);
  const [information, setInformation] = useState(null);

  const [qualification, setQualification] =
    useState(EMPTY_QUALIFICATION);

  const [credential, setCredential] =
    useState(EMPTY_CREDENTIAL);

  const [qualificationId, setQualificationId] =
    useState(null);

  const [credentialId, setCredentialId] =
    useState(null);

  const [documentTarget, setDocumentTarget] =
    useState("");

  const [documentType, setDocumentType] =
    useState("degree_certificate");

  const [documentFile, setDocumentFile] =
    useState(null);

  const [readiness, setReadiness] =
    useState(null);

  const [declarations, setDeclarations] =
    useState([false, false, false, false]);

  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function loadProfile({
    resetInformation = true
  } = {}) {
    const response =
      await api.getCurrentExpertProfile();

    const result = response.data;

    setData(result);

    if (resetInformation) {
      setInformation(
        createInformationForm(result.revision)
      );

      setDirty(false);
    }
  }

  useEffect(() => {
    let cancelled = false;

    async function initialize() {
      try {
        const response =
          await api.getCurrentExpertProfile();

        if (!cancelled) {
          setData(response.data);

          setInformation(
            createInformationForm(
              response.data.revision
            )
          );
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err?.response?.data?.message ||
            "Unable to load professional profile."
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    initialize();

    return () => {
      cancelled = true;
    };
  }, []);

  async function runAction(
    action,
    message,
    {
      reload = true,
      resetInformation = false,
      invalidateReadiness = true
    } = {}
  ) {
    if (busy) return;

    setBusy(true);
    setError("");
    setSuccess("");

    if (invalidateReadiness) {
      setReadiness(null);
      setDeclarations([
        false, false, false, false
      ]);
    }

    try {
      await action();

      if (reload) {
        await loadProfile({
          resetInformation
        });
      }

      setSuccess(message);
    } catch (err) {
      setError(
        err?.response?.data?.message ||
        err?.message ||
        "Unable to complete the request."
      );
    } finally {
      setBusy(false);
    }
  }

  function updateInformation(field, value) {
    setInformation(current => ({
      ...current,
      [field]: value
    }));

    setDirty(true);
    setReadiness(null);
    setDeclarations([
      false, false, false, false
    ]);
  }

  if (loading) {
    return (
      <section className="expert-dashboard-card">
        Loading professional profile...
      </section>
    );
  }

  if (!data || !information) {
    return (
      <section className="expert-dashboard-card">
        <h3>Professional profile</h3>

        <p className="expert-auth-error">
          {error}
        </p>

        <button
          disabled={busy}
          onClick={() =>
            runAction(
              () => loadProfile(),
              "Profile loaded.",
              { reload: false }
            )
          }
        >
          Try again
        </button>
      </section>
    );
  }

  const profileId = data.profile.profile_id;
  const revisionId = data.revision.revision_id;

  const canEdit =
    data.permissions?.canEdit === true;

  const canCreateRevision =
    data.permissions?.canCreateRevision === true;

  const canSubmit =
    data.permissions?.canSubmit === true;

  const qualifications =
    data.qualifications || [];

  const credentials =
    data.credentials || [];

    const documents =
  data.documents || [];

  function saveInformation(event) {
    event.preventDefault();

    const payload = {
      displayName:
        information.displayName.trim(),

      professionalCategory:
        information.professionalCategory,

      professionalTitle:
        information.professionalTitle.trim(),

      specialization:
        optionalText(information.specialization),

      professionalSummary:
        information.professionalSummary.trim(),

      biography:
        optionalText(information.biography),

      yearsOfExperience:
        Number(information.yearsOfExperience),

      country: information.country.trim(),

      state: optionalText(information.state),

      city: information.city.trim(),

      languages:
        splitValues(information.languages),

      professionalDetails: {
        therapeuticApproaches:
          splitValues(
            information.therapeuticApproaches
          ),

        areasOfFocus:
          splitValues(information.areasOfFocus),

        professionalMemberships:
          splitValues(
            information.professionalMemberships
          ),

        awardsAndRecognitions:
          splitValues(
            information.awardsAndRecognitions
          ),

        professionalPhilosophy:
          optionalText(
            information.professionalPhilosophy
          )
      }
    };

    runAction(
      () => api.updateExpertProfileInformation(
        profileId,
        revisionId,
        payload
      ),
      "Professional information saved.",
      { resetInformation: true }
    );
  }

  function saveQualification(event) {
    event.preventDefault();

    const payload = {
      qualificationType:
        qualification.qualificationType,

      qualificationName:
        qualification.qualificationName.trim(),

      institutionName:
        qualification.institutionName.trim(),

      specialization:
        optionalText(qualification.specialization),

      completionYear:
        qualification.completionYear
          ? Number(qualification.completionYear)
          : null
    };

    runAction(async () => {
      if (qualificationId) {
        await api.updateExpertQualification(
          profileId,
          revisionId,
          qualificationId,
          payload
        );
      } else {
        await api.addExpertQualification(
          profileId,
          revisionId,
          payload
        );
      }

      setQualification(EMPTY_QUALIFICATION);
      setQualificationId(null);
    }, "Qualification saved.");
  }

  function saveCredential(event) {
    event.preventDefault();

    const payload = {
      credentialType: credential.credentialType,

      credentialName:
        credential.credentialName.trim(),

      issuingAuthority:
        credential.issuingAuthority.trim(),

      registrationNumber:
        optionalText(credential.registrationNumber),

      issuedOn: credential.issuedOn || null,

      expiresOn: credential.expiresOn || null
    };

    runAction(async () => {
      if (credentialId) {
        await api.updateExpertCredential(
          profileId,
          revisionId,
          credentialId,
          payload
        );
      } else {
        await api.addExpertCredential(
          profileId,
          revisionId,
          payload
        );
      }

      setCredential(EMPTY_CREDENTIAL);
      setCredentialId(null);
    }, "Credential saved.");
  }

  function uploadDocument(event) {
    event.preventDefault();

    const form = event.currentTarget;

    if (!documentFile || !documentTarget) {
      setError(
        "Select a supporting document and its associated record."
      );
      return;
    }

    if (
      documentFile.size === 0 ||
      documentFile.size > 10 * 1024 * 1024
    ) {
      setError(
        "Documents must be non-empty and no larger than 10 MB."
      );
      return;
    }

    const [targetType, targetId] =
      documentTarget.split(":");

    const formData = new FormData();

    formData.append("document", documentFile);
    formData.append("documentType", documentType);
    formData.append(targetType, targetId);

    runAction(async () => {
      await api.uploadExpertProfileDocument(
        profileId,
        revisionId,
        formData
      );

      setDocumentFile(null);
      form.reset();
      setDocumentTarget("");
      setDocumentType("degree_certificate");
    }, "Document uploaded. Security checks are required.");
  }
function downloadDocument(document) {
if (
    !["pending", "clean"].includes(document.scan_status)
) {
    return;
}
  runAction(async () => {
    const response =
      await api.downloadExpertProfileDocument(
        profileId,
        revisionId,
        document.document_id
      );

    const blob = response.data;

    const allowedTypes = [
      "application/pdf",
      "image/jpeg",
      "image/png"
    ];

    if (
      !(blob instanceof Blob) ||
      !allowedTypes.includes(blob.type) ||
      blob.size === 0 ||
      blob.size > 10 * 1024 * 1024
    ) {
      throw new Error(
        "Invalid document received."
      );
    }

    const url = URL.createObjectURL(blob);

    const link = window.document.createElement("a");

    link.href = url;
    link.download =
      document.original_filename || "document";

    try {
      window.document.body.appendChild(link);
      link.click();
    } finally {
      link.remove();

      setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 1000);
    }
  }, "Document downloaded.", {
    reload: false,
    invalidateReadiness: false
  });
}

function removeDocument(document) {
  if (!canEdit || busy) return;

  if (!window.confirm(
    `Remove "${document.original_filename}"?`
  )) {
    return;
  }

  runAction(
    () => api.removeExpertProfileDocument(
      profileId,
      revisionId,
      document.document_id
    ),
    "Document removed."
  );
}
  function checkReadiness() {
    runAction(async () => {
      const response =
        await api.getExpertProfileReadiness(
          profileId,
          revisionId
        );

      setReadiness(response.data);
    }, "Readiness check completed.", {
      reload: false
    });
  }

  function submitProfile() {
    if (
      dirty ||
      !readiness?.ready ||
      !declarations.every(Boolean)
    ) {
      return;
    }

    runAction(async () => {
     await api.submitExpertProfile(
  profileId,
  revisionId,
  {
    confirmation: declarations[0],
    informationAccurate: declarations[1],
    credentialsAuthentic: declarations[2],
    publicationConsent: declarations[3]
  }
);

      onProfileChanged?.();
    }, "Profile submitted for majority review.", {
      resetInformation: true
    });
  }

  return (
    <section className="expert-profile-workspace">

      <section className="expert-dashboard-card">

        <UserRound size={26} />

        <h3>Professional profile</h3>

        <strong>
          {formatLabel(data.revisionStatus)}
        </strong>

        <p>
          Revision {data.revision.revision_number}
          {" · "}
          {formatLabel(data.publication?.status)}
        </p>

        {data.review?.expert_feedback && (
          <p>{data.review.expert_feedback}</p>
        )}

        {data.publication?.hasPublishedRevision && (
          <p>
            Your approved profile remains published
            while new changes undergo review.
          </p>
        )}

        {error && (
          <p
            className="expert-auth-error"
            role="alert"
          >
            {error}
          </p>
        )}

        {success && (
          <p
            className="expert-auth-success"
            role="status"
          >
            {success}
          </p>
        )}

        <button
          disabled={busy || dirty}
          onClick={() =>
            runAction(
              () => loadProfile(),
              "Profile refreshed.",
              { reload: false }
            )
          }
        >
          <RefreshCw size={16} />
          Refresh profile
        </button>

        {canCreateRevision && (
          <button
            disabled={busy}
            onClick={() =>
              runAction(
                () => api.createExpertProfileRevision(
                  profileId,
                  { confirmation: true }
                ),
                "New profile revision created.",
                { resetInformation: true }
              )
            }
          >
            <Plus size={16} />
            Create new revision
          </button>
        )}

      </section>

      <section className="expert-dashboard-card">

        <h3>Professional information</h3>

        <form
          className="expert-auth-form expert-profile-form"
          onSubmit={saveInformation}
        >
          <fieldset disabled={!canEdit || busy}>

            {[
              ["Display name", "displayName", 150],
              ["Professional title", "professionalTitle", 150],
              ["Specialization", "specialization", 2000],
              ["Country", "country", 100],
              ["State", "state", 100],
              ["City", "city", 100]
            ].map(([label, field, maxLength]) => (
              <Field
                key={field}
                label={label}
                value={information[field]}
                maxLength={maxLength}
                required={
                  !["state", "specialization"]
                    .includes(field)
                }
                onChange={value =>
                  updateInformation(field, value)
                }
              />
            ))}

            <Field
              label="Professional category"
              value={information.professionalCategory}
              options={CATEGORIES}
              onChange={value =>
                updateInformation(
                  "professionalCategory",
                  value
                )
              }
            />

            <Field
              label="Years of experience"
              type="number"
              min={0}
              max={80}
              required
              value={information.yearsOfExperience}
              onChange={value =>
                updateInformation(
                  "yearsOfExperience",
                  value
                )
              }
            />

            <Field
              label="Professional summary"
              multiline
              required
              minLength={20}
              maxLength={3000}
              value={information.professionalSummary}
              onChange={value =>
                updateInformation(
                  "professionalSummary",
                  value
                )
              }
            />

            <Field
              label="Biography"
              multiline
              maxLength={10000}
              value={information.biography}
              onChange={value =>
                updateInformation("biography", value)
              }
            />

            {[
              ["Languages", "languages"],
              ["Therapeutic approaches", "therapeuticApproaches"],
              ["Areas of focus", "areasOfFocus"],
              ["Professional memberships", "professionalMemberships"],
              ["Awards and recognitions", "awardsAndRecognitions"]
            ].map(([label, field]) => (
              <Field
                key={field}
                label={`${label} (comma-separated)`}
                value={information[field]}
                required={field === "languages"}
                onChange={value =>
                  updateInformation(field, value)
                }
              />
            ))}

            <Field
              label="Professional philosophy"
              multiline
              maxLength={3000}
              value={information.professionalPhilosophy}
              onChange={value =>
                updateInformation(
                  "professionalPhilosophy",
                  value
                )
              }
            />

            {canEdit && (
              <button
                type="submit"
                disabled={!dirty || busy}
              >
                <Save size={16} />
                Save information
              </button>
            )}

          </fieldset>
        </form>

      </section>

      <section className="expert-dashboard-card">

        <h3>Qualifications</h3>

        {qualifications.map(item => (
          <div
            className="expert-profile-record"
            key={item.qualification_id}
          >
            <strong>
              {item.qualification_name}
            </strong>

            <p>
              {item.institution_name}
              {" · "}
              {item.completion_year || "Year not specified"}
            </p>

            {canEdit && (
              <div className="expert-auth-actions">

                <button
                  disabled={busy}
                  onClick={() => {
                    setQualificationId(
                      item.qualification_id
                    );

                    setQualification({
                      qualificationType:
                        item.qualification_type,
                      qualificationName:
                        item.qualification_name,
                      institutionName:
                        item.institution_name,
                      specialization:
                        item.specialization || "",
                      completionYear:
                        item.completion_year || ""
                    });
                  }}
                >
                  Edit
                </button>

                <button
                  disabled={busy}
                  onClick={() => {
                    if (!window.confirm(
                      "Remove this qualification?"
                    )) return;

                    runAction(
                      () => api.deleteExpertQualification(
                        profileId,
                        revisionId,
                        item.qualification_id
                      ),
                      "Qualification removed."
                    );
                  }}
                >
                  <Trash2 size={15} />
                  Remove
                </button>

              </div>
            )}
          </div>
        ))}

        {canEdit && (
          <form
            className="expert-auth-form"
            onSubmit={saveQualification}
          >
            <fieldset disabled={busy}>

              <Field
                label="Qualification type"
                options={QUALIFICATION_TYPES}
                value={qualification.qualificationType}
                onChange={value =>
                  setQualification(current => ({
                    ...current,
                    qualificationType: value
                  }))
                }
              />

              {[
                ["Qualification name", "qualificationName", 200],
                ["Institution", "institutionName", 250],
                ["Specialization", "specialization", 200]
              ].map(([label, field, maxLength]) => (
                <Field
                  key={field}
                  label={label}
                  value={qualification[field]}
                  required={field !== "specialization"}
                  maxLength={maxLength}
                  onChange={value =>
                    setQualification(current => ({
                      ...current,
                      [field]: value
                    }))
                  }
                />
              ))}

              <Field
                label="Completion year"
                type="number"
                min={1900}
                max={new Date().getFullYear()}
                value={qualification.completionYear}
                onChange={value =>
                  setQualification(current => ({
                    ...current,
                    completionYear: value
                  }))
                }
              />

              <button type="submit">
                <Save size={16} />
                {qualificationId
                  ? "Update qualification"
                  : "Add qualification"}
              </button>

              {qualificationId && (
                <button
                  type="button"
                  onClick={() => {
                    setQualificationId(null);
                    setQualification(EMPTY_QUALIFICATION);
                  }}
                >
                  Cancel editing
                </button>
              )}

            </fieldset>
          </form>
        )}

      </section>

      <section className="expert-dashboard-card">

        <h3>Professional credentials</h3>

        {credentials.map(item => (
          <div
            className="expert-profile-record"
            key={item.credential_id}
          >
            <strong>{item.credential_name}</strong>

            <p>{item.issuing_authority}</p>

            <p>
              {formatLabel(item.credential_type)}
            </p>

            {canEdit && (
              <div className="expert-auth-actions">

                <button
                  disabled={busy}
                  onClick={() => {
                    setCredentialId(item.credential_id);

                    setCredential({
                      credentialType:
                        item.credential_type,
                      credentialName:
                        item.credential_name,
                      issuingAuthority:
                        item.issuing_authority,
                      registrationNumber:
                        item.registration_number || "",
                      issuedOn:
                        item.issued_on?.slice(0, 10) || "",
                      expiresOn:
                        item.expires_on?.slice(0, 10) || ""
                    });
                  }}
                >
                  Edit
                </button>

                <button
                  disabled={busy}
                  onClick={() => {
                    if (!window.confirm(
                      "Remove this credential?"
                    )) return;

                    runAction(
                      () => api.deleteExpertCredential(
                        profileId,
                        revisionId,
                        item.credential_id
                      ),
                      "Credential removed."
                    );
                  }}
                >
                  <Trash2 size={15} />
                  Remove
                </button>

              </div>
            )}
          </div>
        ))}

        {canEdit && (
          <form
            className="expert-auth-form"
            onSubmit={saveCredential}
          >
            <fieldset disabled={busy}>

              <Field
                label="Credential type"
                options={CREDENTIAL_TYPES}
                value={credential.credentialType}
                onChange={value =>
                  setCredential(current => ({
                    ...current,
                    credentialType: value
                  }))
                }
              />

              {[
                ["Credential name", "credentialName", 200],
                ["Issuing authority", "issuingAuthority", 250],
                ["Registration number", "registrationNumber", 150]
              ].map(([label, field, maxLength]) => (
                <Field
                  key={field}
                  label={label}
                  value={credential[field]}
                  maxLength={maxLength}
                  required={
                    field !== "registrationNumber" ||
                    [
                      "professional_registration",
                      "professional_license"
                    ].includes(credential.credentialType)
                  }
                  onChange={value =>
                    setCredential(current => ({
                      ...current,
                      [field]: value
                    }))
                  }
                />
              ))}

              {[
                ["Issue date", "issuedOn"],
                ["Expiry date", "expiresOn"]
              ].map(([label, field]) => (
                <Field
                  key={field}
                  label={label}
                  type="date"
                  value={credential[field]}
                  onChange={value =>
                    setCredential(current => ({
                      ...current,
                      [field]: value
                    }))
                  }
                />
              ))}

              <button type="submit">
                <Save size={16} />
                {credentialId
                  ? "Update credential"
                  : "Add credential"}
              </button>

              {credentialId && (
                <button
                  type="button"
                  onClick={() => {
                    setCredentialId(null);
                    setCredential(EMPTY_CREDENTIAL);
                  }}
                >
                  Cancel editing
                </button>
              )}

            </fieldset>
          </form>
        )}

      </section>

      <section className="expert-dashboard-card">

        <h3>Supporting documents</h3>

        <p>
          Total documents:{" "}
          {data.evidenceSummary?.document_count ?? 0}
        </p>

       <p>
    Available documents:{" "}
    {data.evidenceSummary?.available_document_count ?? 0}
</p>

<p>
    Documents are stored privately and reviewed
    by administrators during professional verification.
</p>
        {documents.length === 0 && (
  <p>No supporting documents uploaded.</p>
)}

{documents.map(document => {
  const linkedQualification =
    qualifications.find(
      item =>
        item.qualification_id ===
        document.qualification_id
    );

  const linkedCredential =
    credentials.find(
      item =>
        item.credential_id ===
        document.credential_id
    );

 const canDownload =
    ["pending", "clean"].includes(document.scan_status);

const documentLabels = {
    pending: "Available for manual review",
    clean: "Available for manual review",
    infected: "Blocked document",
    failed: "Document unavailable"
};

  return (
    <div
      className="expert-profile-record"
      key={document.document_id}
    >
      <strong>
        {document.original_filename}
      </strong>

      <p>
        {formatLabel(document.document_type)}
        {" · "}
        {(Number(document.file_size_bytes) / 1024)
          .toFixed(1)} KB
      </p>

      {linkedQualification && (
        <p>
          Qualification:{" "}
          {linkedQualification.qualification_name}
        </p>
      )}

      {linkedCredential && (
        <p>
          Credential:{" "}
          {linkedCredential.credential_name}
        </p>
      )}

   <p className={
    canDownload
        ? "expert-document-status"
        : "expert-auth-error"
}>
    {documentLabels[document.scan_status] ||
        "Document unavailable"}
</p>

      <div className="expert-auth-actions">
        <button
          type="button"
          disabled={busy || !canDownload}
          onClick={() => downloadDocument(document)}
        >
          <Download size={16} />
          Download
        </button>

        {canEdit && (
          <button
            type="button"
            disabled={busy}
            onClick={() => removeDocument(document)}
          >
            <Trash2 size={16} />
            Remove
          </button>
        )}
      </div>
    </div>
  );
})}

        {canEdit && (
          <form
            className="expert-auth-form"
            onSubmit={uploadDocument}
          >
            <fieldset disabled={busy}>

              <label>
                Associated qualification or credential

                <select
                  required
                  value={documentTarget}
                  onChange={event =>
                    setDocumentTarget(event.target.value)
                  }
                >
                  <option value="">
                    Select a record
                  </option>

                  <optgroup label="Qualifications">
                    {qualifications.map(item => (
                      <option
                        key={item.qualification_id}
                        value={`qualificationId:${item.qualification_id}`}
                      >
                        {item.qualification_name}
                      </option>
                    ))}
                  </optgroup>

                  <optgroup label="Credentials">
                    {credentials.map(item => (
                      <option
                        key={item.credential_id}
                        value={`credentialId:${item.credential_id}`}
                      >
                        {item.credential_name}
                      </option>
                    ))}
                  </optgroup>

                </select>
              </label>

              <Field
                label="Document type"
                options={DOCUMENT_TYPES}
                value={documentType}
                onChange={setDocumentType}
              />

              <label>
                PDF, JPEG or PNG — maximum 10 MB

                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png"
                  required
                  onChange={event =>
                    setDocumentFile(
                      event.target.files?.[0] || null
                    )
                  }
                />
              </label>

              <button type="submit">
                <Upload size={16} />
                Upload supporting document
              </button>

            </fieldset>
          </form>
        )}

      </section>

      {canSubmit && (
        <section className="expert-dashboard-card">

          <FileCheck2 size={25} />

          <h3>Submit for administrator review</h3>

          {dirty && (
            <p>
              Save your professional information
              before checking readiness.
            </p>
          )}

          <button
            disabled={busy || dirty}
            onClick={checkReadiness}
          >
            Check submission readiness
          </button>

          {readiness && (
            <>
              <strong>
                {readiness.ready
                  ? "Ready for submission"
                  : "Requirements incomplete"}
              </strong>

              {(readiness.issues || []).map(
                (issue, index) => (
                  <p
                    key={`${issue.code}-${index}`}
                    className="expert-auth-error"
                  >
                    {issue.message}
                  </p>
                )
              )}
            </>
          )}

          {readiness?.ready && !dirty && (
            <>
              {DECLARATIONS.map((label, index) => (
                <label
                  key={label}
                  className="expert-profile-checkbox"
                >
                  <input
                    type="checkbox"
                    checked={declarations[index]}
                    disabled={busy}
                    onChange={event =>
                      setDeclarations(current =>
                        current.map((value, position) =>
                          position === index
                            ? event.target.checked
                            : value
                        )
                      )
                    }
                  />

                  {label}
                </label>
              ))}

              <button
                disabled={
                  busy ||
                  !declarations.every(Boolean)
                }
                onClick={submitProfile}
              >
                <Send size={16} />
                Submit for majority approval
              </button>
            </>
          )}

        </section>
      )}

    </section>
  );
}