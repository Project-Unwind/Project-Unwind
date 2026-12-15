import test from "node:test";
import assert from "node:assert/strict";

import {
    applicationIdParamSchema,
    personalInformationSchema,
    professionalInformationSchema,
    qualificationInputSchema,
    declarationSchema,
    submitApplicationSchema,
    resubmitApplicationSchema,
    withdrawApplicationSchema
} from "../../src/validators/booking/expertApplication.validator.js";


const ID = "550e8400-e29b-41d4-a716-446655440000";

const personal = {
    fullName: "Test Applicant",
    contactPhone: "+919876543210",
    country: "India",
    state: "Maharashtra",
    city: "Mumbai",
    languages: ["English", "Hindi"]
};

const professional = {
    professionalCategory: "clinical_psychologist",
    professionalTitle: "Clinical Psychologist",
    specialization: "Emotional wellness",
    yearsOfExperience: 5,
    professionalSummary:
        "Professional experience in psychological support.",
    motivation:
        "I want to provide accessible professional support."
};

const qualification = {
    qualificationType: "degree",
    qualificationName: "Master of Psychology",
    institutionName: "Example University",
    completionYear: 2020
};

const valid = (schema, input) =>
    assert.equal(schema.safeParse(input).success, true);

const invalid = (schema, input) =>
    assert.equal(schema.safeParse(input).success, false);


// ============================================
// PERSONAL INFORMATION
// ============================================

test("01 - Accept valid personal information", () => {
    valid(personalInformationSchema, personal);
});

test("02 - Reject empty name", () => {
    invalid(personalInformationSchema, {
        ...personal,
        fullName: ""
    });
});

test("03 - Reject invalid phone number", () => {
    invalid(personalInformationSchema, {
        ...personal,
        contactPhone: "abc123"
    });
});

test("04 - Reject duplicate languages", () => {
    invalid(personalInformationSchema, {
        ...personal,
        languages: ["English", "english"]
    });
});

test("05 - Reject missing languages", () => {
    invalid(personalInformationSchema, {
        ...personal,
        languages: []
    });
});

test("06 - Reject client-controlled email", () => {
    invalid(personalInformationSchema, {
        ...personal,
        contactEmail: "other@example.com"
    });
});

test("07 - Reject client-controlled user ID", () => {
    invalid(personalInformationSchema, {
        ...personal,
        userId: ID
    });
});

test("08 - Reject null byte", () => {
    invalid(personalInformationSchema, {
        ...personal,
        fullName: "Test\u0000Name"
    });
});


// ============================================
// PROFESSIONAL INFORMATION
// ============================================

test("09 - Accept professional information", () => {
    valid(professionalInformationSchema, professional);
});

test("10 - Reject invalid professional category", () => {
    invalid(professionalInformationSchema, {
        ...professional,
        professionalCategory: "administrator"
    });
});

test("11 - Reject negative experience", () => {
    invalid(professionalInformationSchema, {
        ...professional,
        yearsOfExperience: -1
    });
});

test("12 - Reject excessive experience", () => {
    invalid(professionalInformationSchema, {
        ...professional,
        yearsOfExperience: 100
    });
});

test("13 - Reject fractional experience", () => {
    invalid(professionalInformationSchema, {
        ...professional,
        yearsOfExperience: 2.5
    });
});

test("14 - Reject client-controlled approval", () => {
    invalid(professionalInformationSchema, {
        ...professional,
        status: "approved"
    });
});

test("15 - Reject nested prohibited properties", () => {
    invalid(professionalInformationSchema, {
        ...professional,
        professionalDetails: JSON.parse(
            '{"constructor":{"prototype":{"admin":true}}}'
        )
    });
});

test("16 - Reject oversized professional summary", () => {
    invalid(professionalInformationSchema, {
        ...professional,
        professionalSummary: "a".repeat(3001)
    });
});


// ============================================
// QUALIFICATIONS
// ============================================

test("17 - Accept valid qualification", () => {
    valid(qualificationInputSchema, qualification);
});

test("18 - Reject invalid qualification type", () => {
    invalid(qualificationInputSchema, {
        ...qualification,
        qualificationType: "unknown"
    });
});

test("19 - Reject future completion year", () => {
    invalid(qualificationInputSchema, {
        ...qualification,
        completionYear:
            new Date().getUTCFullYear() + 1
    });
});

test("20 - Reject registration without number", () => {
    invalid(qualificationInputSchema, {
        ...qualification,
        qualificationType: "professional_registration",
        issuingAuthority: "Example Authority"
    });
});

test("21 - Reject registration without authority", () => {
    invalid(qualificationInputSchema, {
        ...qualification,
        qualificationType: "professional_registration",
        registrationNumber: "REG-123"
    });
});

test("22 - Accept valid professional registration", () => {
    valid(qualificationInputSchema, {
        ...qualification,
        qualificationType: "professional_registration",
        registrationNumber: "REG-123",
        issuingAuthority: "Example Authority"
    });
});

test("23 - Reject expiry before issue date", () => {
    invalid(qualificationInputSchema, {
        ...qualification,
        issuedOn: "2025-01-01",
        expiresOn: "2024-01-01"
    });
});

test("24 - Reject invalid calendar date", () => {
    invalid(qualificationInputSchema, {
        ...qualification,
        issuedOn: "2025-02-30"
    });
});

test("25 - Reject client-controlled verification", () => {
    invalid(qualificationInputSchema, {
        ...qualification,
        verified: true
    });
});


// ============================================
// IDENTIFIER SECURITY
// ============================================

test("26 - Accept valid application UUID", () => {
    valid(applicationIdParamSchema, {
        applicationId: ID
    });
});

test("27 - Reject SQL injection identifier", () => {
    invalid(applicationIdParamSchema, {
        applicationId: "' OR 1=1 --"
    });
});

test("28 - Reject blind SQL injection identifier", () => {
    invalid(applicationIdParamSchema, {
        applicationId: "'; SELECT pg_sleep(5); --"
    });
});

test("29 - Reject XSS identifier", () => {
    invalid(applicationIdParamSchema, {
        applicationId: "<script>alert(1)</script>"
    });
});

test("30 - Reject prototype pollution input", () => {
    invalid(
        applicationIdParamSchema,
        JSON.parse(
            `{"applicationId":"${ID}","__proto__":{"admin":true}}`
        )
    );
});


// ============================================
// DECLARATION
// ============================================

test("31 - Accept declaration confirmation", () => {
    valid(declarationSchema, {
        accepted: true,
        declarationVersion: "1.0"
    });
});

test("32 - Reject unaccepted declaration", () => {
    invalid(declarationSchema, {
        accepted: false,
        declarationVersion: "1.0"
    });
});

test("33 - Reject client-controlled acceptance time", () => {
    invalid(declarationSchema, {
        accepted: true,
        declarationVersion: "1.0",
        acceptedAt: "2025-01-01"
    });
});


// ============================================
// SUBMISSION
// ============================================

test("34 - Accept valid submission", () => {
    valid(submitApplicationSchema, {
        revisionId: ID,
        confirmation: true
    });
});

test("35 - Reject unconfirmed submission", () => {
    invalid(submitApplicationSchema, {
        revisionId: ID,
        confirmation: false
    });
});

test("36 - Reject client-controlled approval state", () => {
    invalid(submitApplicationSchema, {
        revisionId: ID,
        confirmation: true,
        status: "approved"
    });
});


// ============================================
// CORRECTIONS
// ============================================

test("37 - Accept correction submission", () => {
    valid(resubmitApplicationSchema, {
        revisionId: ID,
        confirmation: true,
        response: "Updated the requested qualifications."
    });
});

test("38 - Reject missing correction response", () => {
    invalid(resubmitApplicationSchema, {
        revisionId: ID,
        confirmation: true
    });
});

test("39 - Reject oversized correction response", () => {
    invalid(resubmitApplicationSchema, {
        revisionId: ID,
        confirmation: true,
        response: "a".repeat(3001)
    });
});


// ============================================
// WITHDRAWAL
// ============================================

test("40 - Accept withdrawal confirmation", () => {
    valid(withdrawApplicationSchema, {
        confirmation: true
    });
});

test("41 - Reject unconfirmed withdrawal", () => {
    invalid(withdrawApplicationSchema, {
        confirmation: false
    });
});

test("42 - Reject oversized withdrawal reason", () => {
    invalid(withdrawApplicationSchema, {
        confirmation: true,
        reason: "a".repeat(1001)
    });
});

test("43 - Preserve legitimate punctuation", () => {
    valid(personalInformationSchema, {
        ...personal,
        fullName: "John O'Connor"
    });
});

test("44 - Reject string confirmation", () => {
    invalid(submitApplicationSchema, {
        revisionId: ID,
        confirmation: "true"
    });
});

test("45 - Reject client-controlled email identity version", () => {
    invalid(personalInformationSchema, {
        ...personal,
        emailIdentityVersion: 999
    });
});