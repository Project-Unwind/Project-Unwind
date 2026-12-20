import "dotenv/config";

import {
  describe,
  it,
  before,
  after
} from "node:test";

import assert from "node:assert/strict";
import crypto from "node:crypto";

const EXPECTED_HOST =
  "ep-lucky-fire-aod5nz60-pooler.c-2.ap-southeast-1.aws.neon.tech";

const enabled =
  process.env.BOOKING_INTEGRATION_TESTS === "true";

if (enabled) {
  assert.equal(
    new URL(process.env.DATABASE_URL).hostname,
    EXPECTED_HOST,
    "Unsafe database: integration testing aborted"
  );

  assert.equal(
    process.env.BOOKING_TEST_DB_HOST,
    EXPECTED_HOST
  );
}

describe(
  "Authentication Token Regression",
  { skip: !enabled },
  () => {

    let pool;
    let createTemporaryToken;
    let verifyTemporaryToken;

    const testUsers = [];

    before(async () => {

      pool = (
        await import("../../src/config/database.js")
      ).default;

      const tokenService = await import(
        "../../src/services/token.service.js"
      );

      createTemporaryToken =
        tokenService.createTemporaryToken;

      verifyTemporaryToken =
        tokenService.verifyTemporaryToken;
    });

    after(async () => {

      if (!pool) return;

      try {
        if (testUsers.length) {
          await pool.query(
            `
              DELETE FROM users
              WHERE user_id = ANY($1::uuid[])
            `,
            [testUsers]
          );
        }
      } finally {
        await pool.end();
      }
    });


    // ========================================
    // TEST HELPERS
    // ========================================

    async function createTestUser() {

      const suffix = crypto
        .randomBytes(8)
        .toString("hex");

      const { rows } = await pool.query(
        `
          INSERT INTO users (
            email,
            username,
            email_verified
          )
          VALUES ($1, $2, FALSE)
          RETURNING *
        `,
        [
          `auth_test_${suffix}@example.invalid`,
          `auth_${suffix}`
        ]
      );

      testUsers.push(rows[0].user_id);

      return rows[0];
    }

    async function getUser(userId) {

      const { rows } = await pool.query(
        `
          SELECT *
          FROM users
          WHERE user_id = $1
        `,
        [userId]
      );

      return rows[0];
    }

    async function getToken(tokenId) {

      const { rows } = await pool.query(
        `
          SELECT *
          FROM auth_tokens
          WHERE token_id = $1
        `,
        [tokenId]
      );

      return rows[0];
    }

    async function issueToken(
      user,
      deliveryMethod = "otp",
      tokenType = "email_verification"
    ) {
      return createTemporaryToken({
        userId: user.user_id,
        tokenType,
        deliveryMethod,
        expiresInMinutes: 10,

        emailIdentityVersion:
          tokenType === "email_verification"
            ? user.email_identity_version
            : null
      });
    }

    async function verifyToken(
      user,
      rawToken,
      deliveryMethod = "otp",
      tokenType = "email_verification"
    ) {
      return verifyTemporaryToken({
        userId: user.user_id,
        rawToken,
        tokenType,
        deliveryMethod,
        maximumAttempts: 5,

        emailIdentityVersion:
          tokenType === "email_verification"
            ? user.email_identity_version
            : null
      });
    }


    // ========================================
    // TOKEN GENERATION
    // ========================================

    it("01 - Generates a six-digit OTP", async () => {

      const user = await createTestUser();
      const result = await issueToken(user);

      assert.match(result.rawToken, /^\d{6}$/);
    });

    it("02 - Generates a 256-bit link token", async () => {

      const user = await createTestUser();

      const result = await issueToken(
        user,
        "link"
      );

      assert.match(
        result.rawToken,
        /^[a-f0-9]{64}$/
      );
    });

    it("03 - Stores a hash instead of raw OTP", async () => {

      const user = await createTestUser();
      const result = await issueToken(user);

      assert.notEqual(
        result.rawToken,
        result.tokenRecord.token_hash
      );
    });

    it("04 - Binds token to current email identity", async () => {

      const user = await createTestUser();
      const result = await issueToken(user);

      assert.equal(
        result.tokenRecord.email_identity_version,
        user.email_identity_version
      );
    });

    it("05 - Rejects missing identity version", async () => {

      const user = await createTestUser();

      await assert.rejects(
        createTemporaryToken({
          userId: user.user_id,
          tokenType: "email_verification",
          deliveryMethod: "otp"
        })
      );
    });

    it("06 - Rejects incorrect identity version", async () => {

      const user = await createTestUser();

      await assert.rejects(
        createTemporaryToken({
          userId: user.user_id,
          tokenType: "email_verification",
          deliveryMethod: "otp",

          emailIdentityVersion: (
            BigInt(user.email_identity_version) + 1n
          ).toString()
        })
      );
    });


    // ========================================
    // TOKEN VERIFICATION
    // ========================================

    it("07 - Accepts correct OTP", async () => {

      const user = await createTestUser();
      const issued = await issueToken(user);

      const result = await verifyToken(
        user,
        issued.rawToken
      );

      assert.equal(result.success, true);
    });

    it("08 - Accepts correct verification link", async () => {

      const user = await createTestUser();

      const issued = await issueToken(
        user,
        "link"
      );

      const result = await verifyToken(
        user,
        issued.rawToken,
        "link"
      );

      assert.equal(result.success, true);
    });

    it("09 - Marks consumed token as used", async () => {

      const user = await createTestUser();
      const issued = await issueToken(user);

      await verifyToken(
        user,
        issued.rawToken
      );

      const stored = await getToken(
        issued.tokenRecord.token_id
      );

      assert.ok(stored.used_at);
    });

    it("10 - Rejects OTP replay", async () => {

      const user = await createTestUser();
      const issued = await issueToken(user);

      const first = await verifyToken(
        user,
        issued.rawToken
      );

      const second = await verifyToken(
        user,
        issued.rawToken
      );

      assert.equal(first.success, true);
      assert.equal(second.success, false);
    });

    it("11 - Rejects link replay", async () => {

      const user = await createTestUser();

      const issued = await issueToken(
        user,
        "link"
      );

      const first = await verifyToken(
        user,
        issued.rawToken,
        "link"
      );

      const second = await verifyToken(
        user,
        issued.rawToken,
        "link"
      );

      assert.equal(first.success, true);
      assert.equal(second.success, false);
    });

    it("12 - Rejects expired OTP", async () => {

      const user = await createTestUser();
      const issued = await issueToken(user);

      await pool.query(
        `
          UPDATE auth_tokens
          SET expires_at =
            clock_timestamp() - INTERVAL '1 minute'
          WHERE token_id = $1
        `,
        [issued.tokenRecord.token_id]
      );

      const result = await verifyToken(
        user,
        issued.rawToken
      );

      assert.equal(result.success, false);
    });


    // ========================================
    // FAILED ATTEMPTS
    // ========================================

    it("13 - Rejects incorrect OTP", async () => {

      const user = await createTestUser();

      await issueToken(user);

      const result = await verifyToken(
        user,
        "000000"
      );

      assert.equal(result.success, false);
      assert.equal(result.reason, "invalid");
    });

    it("14 - Persists incorrect attempt count", async () => {

      const user = await createTestUser();
      const issued = await issueToken(user);

      await verifyToken(user, "000000");

      const stored = await getToken(
        issued.tokenRecord.token_id
      );

      assert.equal(stored.attempt_count, 1);
    });

    it("15 - Enforces maximum five attempts", async () => {

      const user = await createTestUser();

      await issueToken(user);

      let result;

      for (let i = 0; i < 5; i++) {
        result = await verifyToken(
          user,
          "000000"
        );
      }

      assert.equal(
        result.reason,
        "maximum_attempts"
      );
    });

    it("16 - Rejects correct OTP after attempt limit", async () => {

      const user = await createTestUser();
      const issued = await issueToken(user);

      for (let i = 0; i < 5; i++) {
        await verifyToken(user, "000000");
      }

      const result = await verifyToken(
        user,
        issued.rawToken
      );

      assert.equal(result.success, false);

      assert.equal(
        result.reason,
        "maximum_attempts"
      );
    });

    it("17 - Attempt count cannot exceed limit", async () => {

      const user = await createTestUser();
      const issued = await issueToken(user);

      for (let i = 0; i < 8; i++) {
        await verifyToken(user, "000000");
      }

      const stored = await getToken(
        issued.tokenRecord.token_id
      );

      assert.equal(stored.attempt_count, 5);
    });


    // ========================================
    // EMAIL IDENTITY SECURITY
    // ========================================

    it("18 - Email change increments identity version", async () => {

      const user = await createTestUser();

      await pool.query(
        `
          UPDATE users
          SET email = $2
          WHERE user_id = $1
        `,
        [
          user.user_id,
          `changed_${user.email}`
        ]
      );

      const updated = await getUser(
        user.user_id
      );

      assert.equal(
        BigInt(updated.email_identity_version),
        BigInt(user.email_identity_version) + 1n
      );
    });

    it("19 - Email change invalidates old OTP", async () => {

      const user = await createTestUser();
      const issued = await issueToken(user);

      await pool.query(
        `
          UPDATE users
          SET email = $2
          WHERE user_id = $1
        `,
        [
          user.user_id,
          `changed_${user.email}`
        ]
      );

      const updated = await getUser(
        user.user_id
      );

      const result = await verifyToken(
        updated,
        issued.rawToken
      );

      assert.equal(result.success, false);
    });

    it("20 - Email change invalidates old link", async () => {

      const user = await createTestUser();

      const issued = await issueToken(
        user,
        "link"
      );

      await pool.query(
        `
          UPDATE users
          SET email = $2
          WHERE user_id = $1
        `,
        [
          user.user_id,
          `changed_${user.email}`
        ]
      );

      const updated = await getUser(
        user.user_id
      );

      const result = await verifyToken(
        updated,
        issued.rawToken,
        "link"
      );

      assert.equal(result.success, false);
    });

    it("21 - Protects against email A-B-A changes", async () => {

      const user = await createTestUser();
      const issued = await issueToken(user);

      await pool.query(
        `
          UPDATE users
          SET email = $2
          WHERE user_id = $1
        `,
        [
          user.user_id,
          `changed_${user.email}`
        ]
      );

      await pool.query(
        `
          UPDATE users
          SET email = $2
          WHERE user_id = $1
        `,
        [
          user.user_id,
          user.email
        ]
      );

      const updated = await getUser(
        user.user_id
      );

      assert.equal(
        BigInt(updated.email_identity_version),
        BigInt(user.email_identity_version) + 2n
      );

      const result = await verifyToken(
        updated,
        issued.rawToken
      );

      assert.equal(result.success, false);
    });

    it("22 - Rejects legacy unbound tokens", async () => {

      const user = await createTestUser();
      const issued = await issueToken(user);

      await pool.query(
        `
          UPDATE auth_tokens
          SET email_identity_version = NULL
          WHERE token_id = $1
        `,
        [issued.tokenRecord.token_id]
      );

      const result = await verifyToken(
        user,
        issued.rawToken
      );

      assert.equal(result.success, false);
    });

    it("23 - Accepts new OTP after email change", async () => {

      const user = await createTestUser();

      await issueToken(user);

      await pool.query(
        `
          UPDATE users
          SET email = $2
          WHERE user_id = $1
        `,
        [
          user.user_id,
          `changed_${user.email}`
        ]
      );

      const updated = await getUser(
        user.user_id
      );

      const issued = await issueToken(updated);

      const result = await verifyToken(
        updated,
        issued.rawToken
      );

      assert.equal(result.success, true);
    });


    // ========================================
    // BACKWARD COMPATIBILITY
    // ========================================

    for (const tokenType of [
      "password_reset",
      "journal_pin_reset",
      "account_deletion",
      "two_factor",
      "email_change"
    ]) {

      it(
        `Legacy compatibility - ${tokenType}`,
        async () => {

          const user = await createTestUser();

          const issued = await issueToken(
            user,
            "otp",
            tokenType
          );

          const result = await verifyToken(
            user,
            issued.rawToken,
            "otp",
            tokenType
          );

          assert.equal(result.success, true);
        }
      );
    }


    // ========================================
    // CONCURRENT VERIFICATION
    // ========================================

    it("29 - Only one concurrent OTP verification succeeds", async () => {

      const user = await createTestUser();
      const issued = await issueToken(user);

      const results = await Promise.all(
        Array.from(
          { length: 5 },
          () => verifyToken(
            user,
            issued.rawToken
          )
        )
      );

      assert.equal(
        results.filter(r => r.success).length,
        1
      );
    });

    it("30 - Concurrent invalid attempts respect limit", async () => {

      const user = await createTestUser();
      const issued = await issueToken(user);

      await Promise.all(
        Array.from(
          { length: 10 },
          () => verifyToken(user, "000000")
        )
      );

      const stored = await getToken(
        issued.tokenRecord.token_id
      );

      assert.equal(stored.attempt_count, 5);
    });
  }
);