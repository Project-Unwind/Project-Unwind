import test from "node:test";
import assert from "node:assert/strict";

import {
    adminApplicationListQuerySchema,
    adminApplicationParamsSchema,
    adminApplicationRevisionParamsSchema,
    adminApplicationDocumentParamsSchema,
    startApplicationReviewSchema
} from "../../src/validators/booking/adminExpertApplication.validator.js";


const UUID =
    "550e8400-e29b-41d4-a716-446655440000";


const queryCases = [
    ["Default pagination", {}, true],

    ["Valid pagination", {
        page: "2",
        limit: "50"
    }, true],

    ["Valid status", {
        status: "under_review"
    }, true],

    ["Valid category", {
        category: "psychiatrist"
    }, true],

    ["Valid search", {
        search: "Dr. O'Connor"
    }, true],

    ["Valid sorting", {
        sort: "oldest"
    }, true],

    ["Reject zero page", {
        page: "0"
    }, false],

    ["Reject negative page", {
        page: "-1"
    }, false],

    ["Reject excessive page", {
        page: "10001"
    }, false],

    ["Reject excessive limit", {
        limit: "101"
    }, false],

    ["Reject fractional page", {
        page: "1.5"
    }, false],

    ["Reject array pagination", {
        page: ["1", "2"]
    }, false],

    ["Reject SQL injection pagination", {
        page: "1 OR 1=1"
    }, false],

    ["Reject blind SQL injection pagination", {
        limit: "1; SELECT pg_sleep(5)"
    }, false],

    ["Reject SQL injection sorting", {
        sort: "newest; DROP TABLE users"
    }, false],

    ["Reject invalid category", {
        category: "administrator"
    }, false],

    ["Reject draft filter", {
        status: "draft"
    }, false],

    ["Reject oversized search", {
        search: "a".repeat(151)
    }, false],

    ["Reject null byte", {
        search: "abc\0"
    }, false],

    ["Reject client-controlled admin", {
        adminId: UUID
    }, false],

    ["Reject client-controlled visibility", {
        includePrivateDrafts: true
    }, false],

    ["Reject prototype pollution",
        JSON.parse('{"__proto__":{"admin":true}}'),
        false
    ]
];


for (const [name, input, expected] of queryCases) {

    test(name, () => {

        assert.equal(
            adminApplicationListQuerySchema
                .safeParse(input).success,

            expected
        );
    });
}


test("Default query values", () => {

    assert.deepEqual(
        adminApplicationListQuerySchema.parse({}),
        {
            page: 1,
            limit: 20,
            sort: "newest"
        }
    );
});


const parameterCases = [

    [
        "Accept application UUID",
        adminApplicationParamsSchema,
        { applicationId: UUID },
        true
    ],

    [
        "Reject application SQL injection",
        adminApplicationParamsSchema,
        { applicationId: "' OR 1=1 --" },
        false
    ],

    [
        "Reject application XSS identifier",
        adminApplicationParamsSchema,
        { applicationId: "<script>alert(1)</script>" },
        false
    ],

    [
        "Accept revision identifiers",
        adminApplicationRevisionParamsSchema,
        {
            applicationId: UUID,
            revisionId: UUID
        },
        true
    ],

    [
        "Reject missing revision identifier",
        adminApplicationRevisionParamsSchema,
        { applicationId: UUID },
        false
    ],

    [
        "Accept document UUID",
        adminApplicationDocumentParamsSchema,
        { documentId: UUID },
        true
    ],

    [
        "Reject document path traversal",
        adminApplicationDocumentParamsSchema,
        { documentId: "../../private.pdf" },
        false
    ],

    [
        "Accept review confirmation",
        startApplicationReviewSchema,
        { confirmation: true },
        true
    ],

    [
        "Reject false confirmation",
        startApplicationReviewSchema,
        { confirmation: false },
        false
    ],

    [
        "Reject missing confirmation",
        startApplicationReviewSchema,
        {},
        false
    ],

    [
        "Reject client-controlled majority",
        startApplicationReviewSchema,
        {
            confirmation: true,
            requiredApprovals: 1
        },
        false
    ]
];


for (
    const [name, schema, input, expected]
    of parameterCases
) {
    test(name, () => {

        assert.equal(
            schema.safeParse(input).success,
            expected
        );
    });
}