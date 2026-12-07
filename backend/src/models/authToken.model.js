import pool from "../config/database.js";


// ============================================
// VALIDATE EMAIL IDENTITY VERSION
// ============================================

const isValidEmailIdentityVersion = (version) => {
  return (
    typeof version === "string" &&
    /^[1-9]\d*$/.test(version)
  );
};


// ============================================
// CREATE AUTHENTICATION TOKEN
// ============================================

export async function createAuthToken(
  {
    userId,
    tokenHash,
    tokenType,
    deliveryMethod,
    expiresAt,
    emailIdentityVersion = null
  },
  db = pool
) {
  if (
    tokenType === "email_verification" &&
    !isValidEmailIdentityVersion(emailIdentityVersion)
  ) {
    throw new Error(
      "Email identity version is required for email verification"
    );
  }

  if (
    emailIdentityVersion !== null &&
    !isValidEmailIdentityVersion(emailIdentityVersion)
  ) {
    throw new Error("Invalid email identity version");
  }

  const query = `
    INSERT INTO auth_tokens (
      user_id,
      token_hash,
      token_type,
      delivery_method,
      expires_at,
      email_identity_version
    )
    VALUES ($1, $2, $3, $4, $5, $6::bigint)
    RETURNING *
  `;

  const values = [
    userId,
    tokenHash,
    tokenType,
    deliveryMethod,
    expiresAt,
    emailIdentityVersion
  ];

  const { rows } = await db.query(query, values);

  return rows[0];
}


// ============================================
// FIND AUTHENTICATION TOKEN
// ============================================

export async function findAuthToken(
  {
    userId,
    tokenHash,
    tokenType,
    deliveryMethod,
    emailIdentityVersion = null
  },
  db = pool
) {
  if (
    tokenType === "email_verification" &&
    !isValidEmailIdentityVersion(emailIdentityVersion)
  ) {
    return null;
  }

  const query = `
    SELECT *
    FROM auth_tokens
    WHERE user_id = $1
      AND token_hash = $2
      AND token_type = $3
      AND delivery_method = $4
      AND used_at IS NULL
      AND expires_at > clock_timestamp()
      AND (
        $5::bigint IS NULL
        OR email_identity_version = $5::bigint
      )
    LIMIT 1
  `;

  const { rows } = await db.query(query, [
    userId,
    tokenHash,
    tokenType,
    deliveryMethod,
    emailIdentityVersion
  ]);

  return rows[0] || null;
}


// ============================================
// INCREMENT FAILED TOKEN ATTEMPTS
// ============================================

export async function incrementAttemptCount(
  tokenId,
  maximumAttempts = 5,
  db = pool
) {
  if (
    !Number.isSafeInteger(maximumAttempts) ||
    maximumAttempts < 1 ||
    maximumAttempts > 32767
  ) {
    throw new Error("Invalid maximum attempts");
  }

  const query = `
    UPDATE auth_tokens
    SET attempt_count = attempt_count + 1
    WHERE token_id = $1
      AND used_at IS NULL
      AND expires_at > clock_timestamp()
      AND attempt_count < $2
    RETURNING attempt_count
  `;

  const { rows } = await db.query(query, [
    tokenId,
    maximumAttempts
  ]);

  return rows[0] || null;
}


// ============================================
// ATOMICALLY CONSUME AUTHENTICATION TOKEN
// ============================================

export async function markTokenAsUsed(
  tokenId,
  {
    maximumAttempts = 5,
    emailIdentityVersion = null
  } = {},
  db = pool
) {
  if (
    !Number.isSafeInteger(maximumAttempts) ||
    maximumAttempts < 1 ||
    maximumAttempts > 32767
  ) {
    throw new Error("Invalid maximum attempts");
  }

  if (
    emailIdentityVersion !== null &&
    !isValidEmailIdentityVersion(emailIdentityVersion)
  ) {
    throw new Error("Invalid email identity version");
  }

  const query = `
    UPDATE auth_tokens
    SET used_at = clock_timestamp()
    WHERE token_id = $1
      AND used_at IS NULL
      AND expires_at > clock_timestamp()
      AND attempt_count < $2
      AND (
        token_type <> 'email_verification'
        OR (
          $3::bigint IS NOT NULL
          AND email_identity_version = $3::bigint
        )
      )
      AND (
        $3::bigint IS NULL
        OR email_identity_version = $3::bigint
      )
    RETURNING *
  `;

  const { rows } = await db.query(query, [
    tokenId,
    maximumAttempts,
    emailIdentityVersion
  ]);

  return rows[0] || null;
}


// ============================================
// DELETE EXPIRED TOKENS
// ============================================

export async function deleteExpiredTokens(
  db = pool
) {
  const query = `
    DELETE FROM auth_tokens
    WHERE expires_at <= clock_timestamp()
  `;

  await db.query(query);
}


// ============================================
// DELETE USER TOKENS
// ============================================

export async function deleteUserTokens(
  userId,
  tokenType,
  deliveryMethod = null,
  db = pool
) {
  const query = `
    DELETE FROM auth_tokens
    WHERE user_id = $1
      AND token_type = $2
      AND (
        $3::VARCHAR IS NULL
        OR delivery_method = $3
      )
  `;

  await db.query(query, [
    userId,
    tokenType,
    deliveryMethod
  ]);
}


// ============================================
// FIND LATEST ACTIVE TOKEN
// ============================================

export async function findLatestActiveToken(
  {
    userId,
    tokenType,
    deliveryMethod,
    emailIdentityVersion = null
  },
  db = pool
) {
  if (
    tokenType === "email_verification" &&
    !isValidEmailIdentityVersion(emailIdentityVersion)
  ) {
    return null;
  }

  const query = `
    SELECT *
    FROM auth_tokens
    WHERE user_id = $1
      AND token_type = $2
      AND delivery_method = $3
      AND used_at IS NULL
      AND expires_at > clock_timestamp()
      AND (
        $4::bigint IS NULL
        OR email_identity_version = $4::bigint
      )
    ORDER BY created_at DESC, token_id DESC
    LIMIT 1
  `;

  const { rows } = await db.query(query, [
    userId,
    tokenType,
    deliveryMethod,
    emailIdentityVersion
  ]);

  return rows[0] || null;
}


// ============================================
// LOCK LATEST ACTIVE TOKEN
// ============================================

export async function lockLatestActiveToken(
  {
    userId,
    tokenType,
    deliveryMethod,
    emailIdentityVersion = null
  },
  db
) {
  if (!db || db === pool) {
    throw new Error(
      "A transaction client is required"
    );
  }

  if (
    tokenType === "email_verification" &&
    !isValidEmailIdentityVersion(emailIdentityVersion)
  ) {
    return null;
  }

  const query = `
    SELECT *
    FROM auth_tokens
    WHERE user_id = $1
      AND token_type = $2
      AND delivery_method = $3
      AND used_at IS NULL
      AND expires_at > clock_timestamp()
      AND (
        $4::bigint IS NULL
        OR email_identity_version = $4::bigint
      )
    ORDER BY created_at DESC, token_id DESC
    LIMIT 1
    FOR UPDATE
  `;

  const { rows } = await db.query(query, [
    userId,
    tokenType,
    deliveryMethod,
    emailIdentityVersion
  ]);

  return rows[0] || null;
}


// ============================================
// INVALIDATE USER AUTHENTICATION TOKENS
// ============================================

export async function invalidateUserTokens(
  {
    userId,
    tokenType,
    deliveryMethod = null
  },
  db
) {
  if (!db || db === pool) {
    throw new Error(
      "A transaction client is required"
    );
  }

  const query = `
    UPDATE auth_tokens
    SET used_at = clock_timestamp()
    WHERE user_id = $1
      AND token_type = $2
      AND used_at IS NULL
      AND (
        $3::VARCHAR IS NULL
        OR delivery_method = $3
      )
  `;

  const { rowCount } = await db.query(query, [
    userId,
    tokenType,
    deliveryMethod
  ]);

  return rowCount;
}