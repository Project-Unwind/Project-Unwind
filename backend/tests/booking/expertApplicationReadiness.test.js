import test from "node:test";
import assert from "node:assert/strict";
import {
    APPLICATION_DECLARATION_VERSION
} from "../../src/config/booking/expertApplicationPolicy.js";
import {
    evaluateApplicationReadiness
} from "../../src/utils/booking/expertApplicationReadiness.js";


function createApplication() {
    return {
        revision: {
            full_name: "Test Applicant",
            contact_email: "test@example.com",
            contact_phone: "+919876543210",
            country: "India",
            state: "Maharashtra",
            city: "Mumbai",
            languages: ["English", "Hindi"],

            professional_category:
                "clinical_psychologist",

            professional_title:
                "Clinical Psychologist",

            specialization:
                "Emotional wellness",

            years_of_experience: 5,

            professional_summary:
                "Professional experience in psychological support.",

            motivation:
                "I want to provide accessible professional support.",

            professional_details: {},

            email_identity_version: "1",

            declaration_accepted: true,
           declaration_version: APPLICATION_DECLARATION_VERSION,
            declaration_accepted_at:
                new Date().toISOString()
        },

        qualifications: [
            {
                qualification_id: "degree-1",
                qualification_type: "degree",
                qualification_name: "Psychology Degree"
            },
            {
                qualification_id: "registration-1",
                qualification_type:
                    "professional_registration",

                qualification_name:
                    "Professional Registration",

                registration_number: "REG-123",
                issuing_authority: "Example Authority",
                expires_on: "2099-12-31"
            }
        ],

        documents: [
            {
                document_id: "document-1",
                document_type: "identity_proof",
                qualification_id: null,
                scan_status: "clean"
            },
            {
                document_id: "document-2",
                document_type: "degree_certificate",
                qualification_id: "degree-1",
                scan_status: "clean"
            },
            {
                document_id: "document-3",
                document_type: "registration_certificate",
                qualification_id: "registration-1",
                scan_status: "clean"
            }
        ]
    };
}

function assertIssue(application, code) {
    const result =
        evaluateApplicationReadiness(application);

    assert.equal(result.ready, false);

    assert.ok(
        result.issues.some(
            (issue) => issue.code === code
        ),
        `Expected readiness issue: ${code}`
    );
}


test("01 - Complete application is ready", () => {
    const result =
        evaluateApplicationReadiness(
            createApplication()
        );

    assert.equal(result.ready, true);
    assert.equal(result.issues.length, 0);
});

test("02 - Missing personal information", () => {
    const app = createApplication();

    app.revision.full_name = null;

    assertIssue(
        app,
        "PERSONAL_INFORMATION_INCOMPLETE"
    );
});

test("03 - Missing professional information", () => {
    const app = createApplication();

    app.revision.professional_summary = "";

    assertIssue(
        app,
        "PROFESSIONAL_INFORMATION_INCOMPLETE"
    );
});

test("04 - Missing email identity", () => {
    const app = createApplication();

    app.revision.email_identity_version = null;

    assertIssue(app, "EMAIL_IDENTITY_REQUIRED");
});

test("05 - Invalid professional category", () => {
    const app = createApplication();

    app.revision.professional_category = "unknown";

    assertIssue(app, "INVALID_PROFESSIONAL_CATEGORY");
});

test("06 - Missing qualifications", () => {
    const app = createApplication();

    app.qualifications = [];

    assertIssue(app, "QUALIFICATION_REQUIRED");
});

test("07 - Missing required degree", () => {
    const app = createApplication();

    app.qualifications.shift();

    assertIssue(app, "DEGREE_REQUIRED");
});

test("08 - Missing required registration", () => {
    const app = createApplication();

    app.qualifications.pop();

    assertIssue(app, "REGISTRATION_REQUIRED");
});

test("09 - Expired professional registration", () => {
    const app = createApplication();

    app.qualifications[1].expires_on = "2000-01-01";

    assertIssue(app, "REGISTRATION_REQUIRED");
});

test("10 - Registration missing authority", () => {
    const app = createApplication();

    app.qualifications[1].issuing_authority = null;

    assertIssue(app, "REGISTRATION_REQUIRED");
});

test("11 - Missing identity document", () => {
    const app = createApplication();

    app.documents.shift();

    assertIssue(app, "IDENTITY_PROOF_REQUIRED");
});

test("12 - Pending manual review permits submission", () => {
    const app = createApplication();

    app.documents[0].scan_status = "pending";

    const result = evaluateApplicationReadiness(app);

    assert.equal(result.ready, true);
    assert.equal(result.issues.length, 0);
});

test("13 - Infected document blocks submission", () => {
    const app = createApplication();

    app.documents[1].scan_status = "infected";

    assertIssue(app, "UNAVAILABLE_DOCUMENT");
});

test("14 - Failed document blocks submission", () => {
    const app = createApplication();

    app.documents[2].scan_status = "failed";

    assertIssue(app, "UNAVAILABLE_DOCUMENT");
});

test("15 - Missing degree evidence", () => {
    const app = createApplication();

    app.documents.splice(1, 1);

    assertIssue(app, "DEGREE_EVIDENCE_REQUIRED");
});

test("16 - Evidence linked to wrong qualification", () => {
    const app = createApplication();

    app.documents[1].qualification_id =
        "registration-1";

    assertIssue(app, "DEGREE_EVIDENCE_REQUIRED");
});

test("17 - Incorrect evidence document type", () => {
    const app = createApplication();

    app.documents[1].document_type = "other";

    assertIssue(app, "DEGREE_EVIDENCE_REQUIRED");
});

test("18 - Missing declaration acceptance", () => {
    const app = createApplication();

    app.revision.declaration_accepted = false;

    assertIssue(app, "DECLARATION_REQUIRED");
});

test("19 - Outdated declaration version", () => {
    const app = createApplication();

    app.revision.declaration_version = "0.9";

    assertIssue(app, "DECLARATION_REQUIRED");
});

test("20 - Missing declaration timestamp", () => {
    const app = createApplication();

    app.revision.declaration_accepted_at = null;

    assertIssue(app, "DECLARATION_REQUIRED");
});

test("21 - Excessive document count", () => {
    const app = createApplication();

    app.documents = Array.from(
        { length: 6 },
        (_, index) => ({
            document_id: `document-${index}`,
            document_type: "identity_proof",
            qualification_id: null,
            scan_status: "clean"
        })
    );

    assertIssue(app, "DOCUMENT_LIMIT_EXCEEDED");
});

test("22 - Multiple incomplete requirements", () => {
    const app = createApplication();

    app.revision.full_name = null;
    app.revision.declaration_accepted = false;
    app.documents = [];

    const result =
        evaluateApplicationReadiness(app);

    assert.equal(result.ready, false);
    assert.ok(result.issues.length >= 3);
});

test("23 - Pending manual review satisfies evidence requirement", () => {
    const app = createApplication();

    app.documents[1].scan_status = "pending";

    const result = evaluateApplicationReadiness(app);

    assert.equal(result.ready, true);
    assert.equal(result.issues.length, 0);
});

test("24 - Wellness coach does not require registration", () => {
    const app = createApplication();

    app.revision.professional_category =
        "wellness_coach";

    app.revision.professional_title =
        "Wellness Coach";

    app.qualifications = [
        app.qualifications[0]
    ];

    app.documents.pop();

    const result =
        evaluateApplicationReadiness(app);

    assert.equal(result.ready, true);
});

test("25 - Psychiatrist requires registration", () => {
    const app = createApplication();

    app.revision.professional_category =
        "psychiatrist";

    app.qualifications.pop();

    assertIssue(app, "REGISTRATION_REQUIRED");
});

test("26 - Duplicate document slot blocks submission", () => {
    const app = createApplication();

    app.documents.push({
        document_id: "document-4",
        document_type: "identity_proof",
        qualification_id: null,
        scan_status: "pending"
    });

    assertIssue(app, "DUPLICATE_DOCUMENT_SLOT");
});

test("27 - Missing registration evidence blocks submission", () => {
    const app = createApplication();

    app.documents.pop();

    assertIssue(app, "REGISTRATION_EVIDENCE_REQUIRED");
});

test("28 - Unsupported document type blocks submission", () => {
    const app = createApplication();

    app.documents.push({
        document_id: "document-4",
        document_type: "unsupported_type",
        qualification_id: null,
        scan_status: "pending"
    });

    assertIssue(app, "INVALID_DOCUMENT_TYPE");
});