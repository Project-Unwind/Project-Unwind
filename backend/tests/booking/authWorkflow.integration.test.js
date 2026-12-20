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
    "Unsafe database"
  );

  assert.equal(
    process.env.BOOKING_TEST_DB_HOST,
    EXPECTED_HOST
  );
}

describe(
  "Authentication Workflow Regression",
  { skip: !enabled },
  () => {
    let pool;
    let auth;
    let password;
    let tokens;
    let account;

    const testUsers = [];

    before(async () => {
      pool = (
        await import("../../src/config/database.js")
      ).default;

      auth = await import(
        "../../src/services/auth.service.js"
      );

      password = await import(
        "../../src/services/password.service.js"
      );

      tokens = await import(
        "../../src/services/token.service.js"
      );

      account = await import(
        "../../src/services/account.service.js"
      );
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
    // HELPERS
    // ========================================

    async function createTestUser() {
      const suffix = crypto
        .randomBytes(8)
        .toString("hex");

      const hash =
        await password.createPasswordHash(
          "OriginalPassword@123"
        );

      const { rows } = await pool.query(
        `
          INSERT INTO users (
            email,
            username,
            password_hash,
            email_verified
          )
          VALUES ($1, $2, $3, FALSE)
          RETURNING *
        `,
        [
          `workflow_${suffix}@example.invalid`,
          `wf_${suffix}`,
          hash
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

    async function issueToken(
      user,
      deliveryMethod = "otp",
      tokenType = "email_verification"
    ) {
      return tokens.createTemporaryToken({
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

    async function changeEmail(user) {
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

      return getUser(user.user_id);
    }

    // ========================================
    // EMAIL VERIFICATION
    // ========================================

    it("01 - Email verification using OTP", async () => {
      const user = await createTestUser();
      const issued = await issueToken(user);

      const result =
        await auth.verifyEmailWithOTP({
          email: user.email,
          otp: issued.rawToken
        });

      assert.equal(result.alreadyVerified, false);

      const updated = await getUser(user.user_id);

      assert.equal(updated.email_verified, true);
    });

    it("02 - Email verification using link", async () => {
      const user = await createTestUser();
      const issued = await issueToken(user, "link");

      await auth.verifyEmailWithLink({
        userId: user.user_id,
        token: issued.rawToken
      });

      const updated = await getUser(user.user_id);

      assert.equal(updated.email_verified, true);
    });

    it("03 - Incorrect OTP does not verify email", async () => {
      const user = await createTestUser();

      await issueToken(user);

      await assert.rejects(
        auth.verifyEmailWithOTP({
          email: user.email,
          otp: "000000"
        }),
        error => error.statusCode === 400
      );

      const updated = await getUser(user.user_id);

      assert.equal(updated.email_verified, false);
    });

    it("04 - Incorrect attempts persist after rejection", async () => {
      const user = await createTestUser();
      const issued = await issueToken(user);

      await assert.rejects(
        auth.verifyEmailWithOTP({
          email: user.email,
          otp: "000000"
        })
      );

      const { rows } = await pool.query(
        `
          SELECT attempt_count
          FROM auth_tokens
          WHERE token_id = $1
        `,
        [issued.tokenRecord.token_id]
      );

      assert.equal(rows[0].attempt_count, 1);
    });

    it("05 - Maximum OTP attempts enforced", async () => {
      const user = await createTestUser();
      const issued = await issueToken(user);

      for (let i = 0; i < 5; i++) {
        await assert.rejects(
          auth.verifyEmailWithOTP({
            email: user.email,
            otp: "000000"
          })
        );
      }

      await assert.rejects(
        auth.verifyEmailWithOTP({
          email: user.email,
          otp: issued.rawToken
        }),
        error => error.statusCode === 429
      );
    });

    it("06 - OTP verification invalidates sibling link", async () => {
      const user = await createTestUser();

      const otp = await issueToken(user);
      const link = await issueToken(user, "link");

      await auth.verifyEmailWithOTP({
        email: user.email,
        otp: otp.rawToken
      });

      const { rows } = await pool.query(
        `
          SELECT used_at
          FROM auth_tokens
          WHERE token_id = $1
        `,
        [link.tokenRecord.token_id]
      );

      assert.ok(rows[0].used_at);
    });

    it("07 - Link verification invalidates sibling OTP", async () => {
      const user = await createTestUser();

      const otp = await issueToken(user);
      const link = await issueToken(user, "link");

      await auth.verifyEmailWithLink({
        userId: user.user_id,
        token: link.rawToken
      });

      const { rows } = await pool.query(
        `
          SELECT used_at
          FROM auth_tokens
          WHERE token_id = $1
        `,
        [otp.tokenRecord.token_id]
      );

      assert.ok(rows[0].used_at);
    });

    it("08 - Verification replay is idempotent", async () => {
      const user = await createTestUser();
      const issued = await issueToken(user);

      await auth.verifyEmailWithOTP({
        email: user.email,
        otp: issued.rawToken
      });

      const result =
        await auth.verifyEmailWithOTP({
          email: user.email,
          otp: issued.rawToken
        });

      assert.equal(result.alreadyVerified, true);
    });

    it("09 - Internal identity version is not exposed", async () => {
      const user = await createTestUser();
      const issued = await issueToken(user);

      const result =
        await auth.verifyEmailWithOTP({
          email: user.email,
          otp: issued.rawToken
        });

      assert.equal(
        Object.hasOwn(
          result.user,
          "email_identity_version"
        ),
        false
      );

      assert.equal(
        Object.hasOwn(
          result.user,
          "password_hash"
        ),
        false
      );
    });

    // ========================================
    // EMAIL IDENTITY PROTECTION
    // ========================================

    it("10 - Email change resets verification status", async () => {
      const user = await createTestUser();
      const issued = await issueToken(user);

      await auth.verifyEmailWithOTP({
        email: user.email,
        otp: issued.rawToken
      });

      const updated = await changeEmail(user);

      assert.equal(updated.email_verified, false);
    });

    it("11 - Old OTP cannot verify changed email", async () => {
      const user = await createTestUser();
      const issued = await issueToken(user);

      const updated = await changeEmail(user);

      await assert.rejects(
        auth.verifyEmailWithOTP({
          email: updated.email,
          otp: issued.rawToken
        }),
        error => error.statusCode === 400
      );

      const stored = await getUser(user.user_id);

      assert.equal(stored.email_verified, false);
    });

    it("12 - Old link cannot verify changed email", async () => {
      const user = await createTestUser();

      const issued = await issueToken(user, "link");

      await changeEmail(user);

      await assert.rejects(
        auth.verifyEmailWithLink({
          userId: user.user_id,
          token: issued.rawToken
        }),
        error => error.statusCode === 400
      );
    });

    it("13 - Old OTP rejected after A-B-A email change", async () => {
      const user = await createTestUser();
      const issued = await issueToken(user);

      await changeEmail(user);

      await pool.query(
        `
          UPDATE users
          SET email = $2
          WHERE user_id = $1
        `,
        [user.user_id, user.email]
      );

      await assert.rejects(
        auth.verifyEmailWithOTP({
          email: user.email,
          otp: issued.rawToken
        }),
        error => error.statusCode === 400
      );
    });

    it("14 - New identity can be verified normally", async () => {
      const user = await createTestUser();

      await issueToken(user);

      const updated = await changeEmail(user);
      const issued = await issueToken(updated);

      await auth.verifyEmailWithOTP({
        email: updated.email,
        otp: issued.rawToken
      });

      const stored = await getUser(user.user_id);

      assert.equal(stored.email_verified, true);
    });

    // ========================================
    // PASSWORD RECOVERY
    // ========================================

    it("15 - Password reset using OTP", async () => {
      const user = await createTestUser();

      const issued = await issueToken(
        user,
        "otp",
        "password_reset"
      );

      const result =
        await password.resetPasswordUsingOTP({
          email: user.email,
          otp: issued.rawToken,
          newPassword: "NewPassword@456"
        });

      assert.equal(result, true);

      const updated = await getUser(user.user_id);

      assert.equal(
        await password.verifyPassword(
          "NewPassword@456",
          updated.password_hash
        ),
        true
      );

      assert.equal(
        await password.verifyPassword(
          "OriginalPassword@123",
          updated.password_hash
        ),
        false
      );
    });

    it("16 - Password reset using link", async () => {
      const user = await createTestUser();

      const issued = await issueToken(
        user,
        "link",
        "password_reset"
      );

      const result =
        await password.resetPasswordUsingLink({
          userId: user.user_id,
          token: issued.rawToken,
          newPassword: "NewPassword@456"
        });

      assert.equal(result, true);

      const updated = await getUser(user.user_id);

      assert.equal(
        await password.verifyPassword(
          "NewPassword@456",
          updated.password_hash
        ),
        true
      );
    });

    it("17 - Password reset removes remaining tokens", async () => {
      const user = await createTestUser();

      const otp = await issueToken(
        user,
        "otp",
        "password_reset"
      );

      await issueToken(
        user,
        "link",
        "password_reset"
      );

      await password.resetPasswordUsingOTP({
        email: user.email,
        otp: otp.rawToken,
        newPassword: "NewPassword@456"
      });

      const { rows } = await pool.query(
        `
          SELECT COUNT(*)::integer AS count
          FROM auth_tokens
          WHERE user_id = $1
          AND token_type = 'password_reset'
        `,
        [user.user_id]
      );

      assert.equal(rows[0].count, 0);
    });

    it("18 - Incorrect password reset OTP preserves password", async () => {
      const user = await createTestUser();

      await issueToken(
        user,
        "otp",
        "password_reset"
      );

      await assert.rejects(
        password.resetPasswordUsingOTP({
          email: user.email,
          otp: "000000",
          newPassword: "NewPassword@456"
        })
      );

      const updated = await getUser(user.user_id);

      assert.equal(
        updated.password_hash,
        user.password_hash
      );
    });

    it("19 - Logged-in password change works", async () => {
      const user = await createTestUser();

      const result =
        await password.changeUserPassword({
          userId: user.user_id,
          currentPassword: "OriginalPassword@123",
          newPassword: "NewPassword@456"
        });

      assert.equal(result, true);

      const updated = await getUser(user.user_id);

      assert.equal(
        await password.verifyPassword(
          "NewPassword@456",
          updated.password_hash
        ),
        true
      );
    });

    // ========================================
    // ACCOUNT DELETION AUTHORIZATION
    // ========================================

    it("20 - Account deletion OTP generates authorization token", async () => {
      const user = await createTestUser();

      const issued = await issueToken(
        user,
        "otp",
        "account_deletion"
      );

      const result =
        await account.verifyAccountDeletionOtp({
          userId: user.user_id,
          otp: issued.rawToken
        });

      assert.match(
        result.deletionToken,
        /^[a-f0-9]{64}$/
      );

      assert.equal(result.expiresInMinutes, 10);
    });

    it("21 - Account deletion OTP cannot be replayed", async () => {
      const user = await createTestUser();

      const issued = await issueToken(
        user,
        "otp",
        "account_deletion"
      );

      await account.verifyAccountDeletionOtp({
        userId: user.user_id,
        otp: issued.rawToken
      });

      await assert.rejects(
        account.verifyAccountDeletionOtp({
          userId: user.user_id,
          otp: issued.rawToken
        })
      );
    });

    it("22 - Incorrect deletion OTP is rejected", async () => {
      const user = await createTestUser();

      await issueToken(
        user,
        "otp",
        "account_deletion"
      );

      await assert.rejects(
        account.verifyAccountDeletionOtp({
          userId: user.user_id,
          otp: "000000"
        }),
        error => error.statusCode === 400
      );

      assert.ok(await getUser(user.user_id));
    });

    // ========================================
    // CONCURRENT EMAIL VERIFICATION
    // ========================================

    it("23 - Concurrent OTP verification changes state only once", async () => {
      const user = await createTestUser();
      const issued = await issueToken(user);

      const results = await Promise.all(
        Array.from(
          { length: 5 },
          () => auth.verifyEmailWithOTP({
            email: user.email,
            otp: issued.rawToken
          })
        )
      );

      assert.equal(
        results.filter(
          r => r.alreadyVerified === false
        ).length,
        1
      );

      assert.equal(
        results.filter(
          r => r.alreadyVerified === true
        ).length,
        4
      );
    });

    it("24 - Concurrent OTP and link verify only once", async () => {
      const user = await createTestUser();

      const otp = await issueToken(user);
      const link = await issueToken(user, "link");

      const results = await Promise.all([
        auth.verifyEmailWithOTP({
          email: user.email,
          otp: otp.rawToken
        }),

        auth.verifyEmailWithLink({
          userId: user.user_id,
          token: link.rawToken
        })
      ]);

      assert.equal(
        results.filter(
          r => r.alreadyVerified === false
        ).length,
        1
      );

      const updated = await getUser(user.user_id);

      assert.equal(updated.email_verified, true);
    });
  }
);