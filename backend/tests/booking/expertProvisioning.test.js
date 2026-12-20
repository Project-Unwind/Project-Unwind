import test from "node:test";

import assert from "node:assert/strict";

import {
    provisionExpertSchema
} from "../../src/validators/booking/expertProvisioning.validator.js";

import {
    mapProvisioningError,
    provisionApprovedExpert
} from "../../src/services/booking/expertProvisioning.service.js";


const VALID_GRANT_ID =
    "11111111-1111-4111-8111-111111111111";

const VALID_ADMIN_ID =
    "22222222-2222-4222-8222-222222222222";

const VALID_SESSION_ID =
    "33333333-3333-4333-8333-333333333333";


const validInput = {

    grantId: VALID_GRANT_ID,

    confirmation: true

};


// ============================================
// REQUEST VALIDATION
// ============================================

test("accepts a valid provisioning request", () => {

    assert.equal(
        provisionExpertSchema.safeParse(
            validInput
        ).success,
        true
    );

});


const invalidInputs = [

    ["missing grant ID", {
        confirmation: true
    }],

    ["invalid UUID", {
        ...validInput,
        grantId: "invalid"
    }],

    ["null grant ID", {
        ...validInput,
        grantId: null
    }],

    ["missing confirmation", {
        grantId: VALID_GRANT_ID
    }],

    ["false confirmation", {
        ...validInput,
        confirmation: false
    }],

    ["string confirmation", {
        ...validInput,
        confirmation: "true"
    }],

    ["email override", {
        ...validInput,
        email: "attacker@example.com"
    }],

    ["display name override", {
        ...validInput,
        displayName: "Unauthorized expert"
    }],

    ["specialization override", {
        ...validInput,
        specialization: "Unauthorized specialization"
    }],

    ["biography override", {
        ...validInput,
        bio: "Unauthorized biography"
    }],

    ["role injection", {
        ...validInput,
        role: "admin"
    }],

    ["listing override", {
        ...validInput,
        isListed: true
    }],

    ["status override", {
        ...validInput,
        onboardingStatus: "active"
    }],

    ["administrator identity override", {
        ...validInput,
        adminUserId: VALID_ADMIN_ID
    }],

    ["administrator session override", {
        ...validInput,
        adminSessionId: VALID_SESSION_ID
    }],

    ["SQL injection payload", {
        ...validInput,
        grantId: "' OR 1=1 --"
    }],

    ["XSS payload in grant ID", {
        ...validInput,
        grantId: "<script>alert(1)</script>"
    }],

    ["prototype pollution payload",

        JSON.parse(
            `{
                "grantId": "${VALID_GRANT_ID}",
                "confirmation": true,
                "__proto__": {
                    "isAdmin": true
                }
            }`
        )

    ],

    ["array payload", [
        validInput
    ]],

    ["null payload", null]

];


for (const [name, input] of invalidInputs) {

    test(`rejects ${name}`, () => {

        assert.equal(

            provisionExpertSchema.safeParse(
                input
            ).success,

            false

        );

    });

}


// ============================================
// DATABASE ERROR MAPPING
// ============================================

const errorMappings = [

    ["42501", 403],

    ["23505", 409],

    ["55000", 409],

    ["23514", 409],

    ["23503", 409],

    ["40001", 503],

    ["40P01", 503],

    ["55P03", 503]

];


for (const [code, expectedStatus] of errorMappings) {

    test(`maps database error ${code} safely`, () => {

        const error = Object.assign(

            new Error(
                "Internal database information"
            ),

            { code }

        );

        const mapped =
            mapProvisioningError(error);

        assert.equal(
            mapped.statusCode,
            expectedStatus
        );

        assert.equal(

            mapped.message.includes(
                "Internal database information"
            ),

            false

        );

    });

}


test("preserves unexpected errors", () => {

    const error =
        new Error("Unexpected error");

    assert.equal(
        mapProvisioningError(error),
        error
    );

});


// ============================================
// INTERNAL SERVICE VALIDATION
// ============================================

test("rejects missing administrator session", async () => {

    await assert.rejects(

        () => provisionApprovedExpert({

            grantId: VALID_GRANT_ID,

            adminUserId: VALID_ADMIN_ID

        }),

        {
            statusCode: 400
        }

    );

});


test("rejects invalid internal grant ID", async () => {

    await assert.rejects(

        () => provisionApprovedExpert({

            grantId: "invalid",

            adminUserId: VALID_ADMIN_ID,

            adminSessionId: VALID_SESSION_ID

        }),

        {
            statusCode: 400
        }

    );

});


test("rejects unauthorized internal fields", async () => {

    await assert.rejects(

        () => provisionApprovedExpert({

            grantId: VALID_GRANT_ID,

            adminUserId: VALID_ADMIN_ID,

            adminSessionId: VALID_SESSION_ID,

            isListed: true

        }),

        {
            statusCode: 400
        }

    );

});