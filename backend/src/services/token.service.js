import crypto from "crypto";

import pool from "../config/database.js";

import {
  generateAccessToken,
  generateRefreshToken
} from "../utils/generateTokens.js";

import { hashToken } from "../utils/hashToken.js";

import {
  createAuthToken,
  lockLatestActiveToken,
  incrementAttemptCount,
  markTokenAsUsed,
  deleteUserTokens
} from "../models/authToken.model.js";


// ============================================
// TOKEN CONFIGURATION
// ============================================

const TOKEN_CONFIG = Object.freeze({
  DEFAULT_EXPIRY_MINUTES: 15,
  DEFAULT_MAXIMUM_ATTEMPTS: 5,
  MAXIMUM_ALLOWED_ATTEMPTS: 32767,
  GENERATION_ATTEMPTS: 5,
  OTP_MINIMUM: 100000,
  OTP_MAXIMUM: 1000000,
  LINK_TOKEN_BYTES: 32
});


// ============================================
// ACCESS TOKEN
// ============================================

export function createAccessToken(user) {
  return generateAccessToken(user);
}


// ============================================
// REFRESH TOKEN
// ============================================

export function createRefreshToken(user) {
  const refreshToken = generateRefreshToken(user);

  return {
    refreshToken,
    refreshTokenHash: hashToken(refreshToken)
  };
}


// ============================================
// EMAIL IDENTITY VALIDATION
// ============================================

const isValidEmailIdentityVersion = (version) => {
  return (
    typeof version === "string" &&
    /^[1-9]\d*$/.test(version)
  );
};


// ============================================
// TRANSACTION MANAGEMENT
// ============================================

const withTokenTransaction = async (
  callback,
  db = null
) => {

  // Reuse the caller's transaction if supplied.

  if (db) {
    if (db === pool) {
      throw new Error(
        "A transaction client is required"
      );
    }

    return callback(db);
  }

  // Otherwise manage an independent transaction.

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const result = await callback(client);

    await client.query("COMMIT");

    return result;

  } catch (error) {

    await client.query("ROLLBACK");

    throw error;

  } finally {

    client.release();
  }
};


// ============================================
// LOCK TOKEN OWNER
// ============================================

const lockTokenOwner = async (
  userId,
  db
) => {
  const { rows } = await db.query(
    `
      SELECT
        user_id,
        email_identity_version
      FROM users
      WHERE user_id = $1
      FOR UPDATE
    `,
    [userId]
  );

  return rows[0] || null;
};


// ============================================
// GENERATE RAW TEMPORARY TOKEN
// ============================================

const generateRawToken = (deliveryMethod) => {

  if (deliveryMethod === "otp") {
    return crypto.randomInt(
      TOKEN_CONFIG.OTP_MINIMUM,
      TOKEN_CONFIG.OTP_MAXIMUM
    ).toString();
  }

  if (deliveryMethod === "link") {
    return crypto.randomBytes(
      TOKEN_CONFIG.LINK_TOKEN_BYTES
    ).toString("hex");
  }

  throw new Error(
    "Invalid token delivery method"
  );
};


// ============================================
// VALIDATE TOKEN EXPIRY
// ============================================

const validateExpiry = (expiresInMinutes) => {
  if (
    !Number.isSafeInteger(expiresInMinutes) ||
    expiresInMinutes <= 0 ||
    expiresInMinutes > 2147483647
  ) {
    throw new Error(
      "Invalid token expiry duration"
    );
  }
};


// ============================================
// VALIDATE MAXIMUM ATTEMPTS
// ============================================

const validateMaximumAttempts = (
  maximumAttempts
) => {
  if (
    !Number.isSafeInteger(maximumAttempts) ||
    maximumAttempts < 1 ||
    maximumAttempts >
      TOKEN_CONFIG.MAXIMUM_ALLOWED_ATTEMPTS
  ) {
    throw new Error(
      "Invalid maximum token attempts"
    );
  }
};


// ============================================
// CALCULATE EXPIRY USING DATABASE CLOCK
// ============================================

const getTokenExpiry = async (
  expiresInMinutes,
  db
) => {
  const { rows } = await db.query(
    `
      SELECT
        clock_timestamp() +
        make_interval(mins => $1::integer)
        AS expires_at
    `,
    [expiresInMinutes]
  );

  return rows[0].expires_at;
};


// ============================================
// SAFE TOKEN HASH COMPARISON
// ============================================

const tokenHashesMatch = (
  suppliedHash,
  storedHash
) => {
  if (
    typeof suppliedHash !== "string" ||
    typeof storedHash !== "string"
  ) {
    return false;
  }

  const suppliedBuffer = Buffer.from(
    suppliedHash,
    "utf8"
  );

  const storedBuffer = Buffer.from(
    storedHash,
    "utf8"
  );

  if (
    suppliedBuffer.length !==
    storedBuffer.length
  ) {
    return false;
  }

  return crypto.timingSafeEqual(
    suppliedBuffer,
    storedBuffer
  );
};


// ============================================
// CREATE TEMPORARY TOKEN
// ============================================

export async function createTemporaryToken(
  {
    userId,
    tokenType,
    deliveryMethod,

    expiresInMinutes =
      TOKEN_CONFIG.DEFAULT_EXPIRY_MINUTES,

    emailIdentityVersion = null
  },
  db = null
) {

  validateExpiry(expiresInMinutes);

  if (
    !["otp", "link"].includes(deliveryMethod)
  ) {
    throw new Error(
      "Invalid token delivery method"
    );
  }

  return withTokenTransaction(
    async (client) => {

      const user = await lockTokenOwner(
        userId,
        client
      );

      if (!user) {
        throw new Error(
          "Token owner does not exist"
        );
      }

      // Email verification requires explicit
      // identity binding from the caller.

      if (tokenType === "email_verification") {

        if (
          !isValidEmailIdentityVersion(
            emailIdentityVersion
          ) ||
          emailIdentityVersion !==
            user.email_identity_version
        ) {
          throw new Error(
            "Invalid or outdated email identity"
          );
        }
      }

      // Validate optional identity binding for
      // other token types.

      if (
        emailIdentityVersion !== null &&
        (
          !isValidEmailIdentityVersion(
            emailIdentityVersion
          ) ||
          emailIdentityVersion !==
            user.email_identity_version
        )
      ) {
        throw new Error(
          "Invalid or outdated email identity"
        );
      }

      // Remove previous tokens of the same type
      // and delivery method.

      await deleteUserTokens(
        userId,
        tokenType,
        deliveryMethod,
        client
      );

      // Retry if a generated token hash collides
      // with an existing unique token hash.

      for (
        let attempt = 0;
        attempt < TOKEN_CONFIG.GENERATION_ATTEMPTS;
        attempt++
      ) {

        const rawToken =
          generateRawToken(deliveryMethod);

        const tokenHash = hashToken(rawToken);

        const expiresAt = await getTokenExpiry(
          expiresInMinutes,
          client
        );

        await client.query(
          "SAVEPOINT temporary_token_generation"
        );

        try {

          const tokenRecord =
            await createAuthToken(
              {
                userId,
                tokenHash,
                tokenType,
                deliveryMethod,
                expiresAt,
                emailIdentityVersion
              },
              client
            );

          await client.query(
            "RELEASE SAVEPOINT temporary_token_generation"
          );

          return {
            rawToken,
            tokenRecord
          };

        } catch (error) {

          await client.query(
            "ROLLBACK TO SAVEPOINT temporary_token_generation"
          );

          await client.query(
            "RELEASE SAVEPOINT temporary_token_generation"
          );

          const isTokenCollision =
            error.code === "23505" &&
            error.constraint ===
              "auth_tokens_token_hash_key";

          if (!isTokenCollision) {
            throw error;
          }
        }
      }

      throw new Error(
        "Unable to generate a unique authentication token"
      );
    },
    db
  );
}


// ============================================
// VERIFY TEMPORARY TOKEN
// ============================================

export async function verifyTemporaryToken(
  {
    userId,
    rawToken,
    tokenType,
    deliveryMethod,

    maximumAttempts =
      TOKEN_CONFIG.DEFAULT_MAXIMUM_ATTEMPTS,

    emailIdentityVersion = null
  },
  db = null
) {

  validateMaximumAttempts(maximumAttempts);

  return withTokenTransaction(
    async (client) => {

      // Standard lock order:
      // User -> Authentication token

      const user = await lockTokenOwner(
        userId,
        client
      );

      if (!user) {
        return {
          success: false,
          reason: "expired_or_missing"
        };
      }

      // Reject missing or stale email identities.

      if (tokenType === "email_verification") {

        if (
          !isValidEmailIdentityVersion(
            emailIdentityVersion
          ) ||
          emailIdentityVersion !==
            user.email_identity_version
        ) {
          return {
            success: false,
            reason: "expired_or_missing"
          };
        }
      }

      if (
        emailIdentityVersion !== null &&
        (
          !isValidEmailIdentityVersion(
            emailIdentityVersion
          ) ||
          emailIdentityVersion !==
            user.email_identity_version
        )
      ) {
        return {
          success: false,
          reason: "expired_or_missing"
        };
      }

      // Retrieve and lock the latest active token.

      const activeToken =
        await lockLatestActiveToken(
          {
            userId,
            tokenType,
            deliveryMethod,
            emailIdentityVersion
          },
          client
        );

      if (!activeToken) {
        return {
          success: false,
          reason: "expired_or_missing"
        };
      }

      // Enforce binding for any stored bound token,
      // even when the caller omitted the version.

      if (
        activeToken.email_identity_version !== null &&
        activeToken.email_identity_version !==
          user.email_identity_version
      ) {
        return {
          success: false,
          reason: "expired_or_missing"
        };
      }

      // Check failed attempt limit.

      if (
        activeToken.attempt_count >= maximumAttempts
      ) {
        return {
          success: false,
          reason: "maximum_attempts"
        };
      }

      // Compare only against the locked token.

      const suppliedHash =
        typeof rawToken === "string"
          ? hashToken(rawToken)
          : null;

      const isValidToken = tokenHashesMatch(
        suppliedHash,
        activeToken.token_hash
      );

      if (!isValidToken) {

        const updatedToken =
          await incrementAttemptCount(
            activeToken.token_id,
            maximumAttempts,
            client
          );

        if (!updatedToken) {
          return {
            success: false,
            reason: "expired_or_missing"
          };
        }

        if (
          updatedToken.attempt_count >=
          maximumAttempts
        ) {
          return {
            success: false,
            reason: "maximum_attempts"
          };
        }

        return {
          success: false,
          reason: "invalid"
        };
      }

      // Atomically consume the verified token.

      const consumedToken =
        await markTokenAsUsed(
          activeToken.token_id,
          {
            maximumAttempts,

            emailIdentityVersion:
              activeToken.email_identity_version
          },
          client
        );

      // Never report success if consumption failed.

      if (!consumedToken) {
        return {
          success: false,
          reason: "expired_or_missing"
        };
      }

      return {
        success: true,
        tokenRecord: consumedToken
      };
    },
    db
  );
}