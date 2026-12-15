import pg from "pg";
import dotenv from "dotenv";

const { Pool } = pg;

const isTestEnvironment = process.env.NODE_ENV === "test";

if (isTestEnvironment) {
  const testConfig = dotenv.config({
    path: ".env.test",
    override: true
  });

  if (testConfig.error) {
    throw new Error("Missing or unreadable .env.test file");
  }

  const testDatabaseUrl = testConfig.parsed?.DATABASE_URL;
  const expectedHost = testConfig.parsed?.TEST_DATABASE_HOST;

  if (!testDatabaseUrl || !expectedHost) {
    throw new Error(
      "Test database configuration is incomplete"
    );
  }

  const actualHost = new URL(testDatabaseUrl).hostname;

  if (actualHost !== expectedHost) {
    throw new Error(
      "Unsafe test database connection: hostname mismatch"
    );
  }

  const developmentConfig = dotenv.config({
    path: ".env",
    processEnv: {}
  });

  const developmentDatabaseUrl =
    developmentConfig.parsed?.DATABASE_URL;

  const normalizeHost = (host) =>
    host.toLowerCase().replace("-pooler.", ".");

  if (
    developmentDatabaseUrl &&
    normalizeHost(actualHost) ===
      normalizeHost(new URL(developmentDatabaseUrl).hostname)
  ) {
    throw new Error(
      "Integration tests cannot use the development database"
    );
  }

  process.env.DATABASE_URL = testDatabaseUrl;

  console.log("[DATABASE] Isolated test configuration loaded");
} else {
  dotenv.config();
}

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is not configured");
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  connectionTimeoutMillis: 10000,
  idleTimeoutMillis: 30000
});

export async function testDatabaseConnection() {
  const result = await pool.query(
    "SELECT NOW() AS current_time"
  );

  return result.rows[0];
}

export default pool;