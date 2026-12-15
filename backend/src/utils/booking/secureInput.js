import { z } from "zod";

const FORBIDDEN_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype"
]);

const MAX_INPUT_DEPTH = 32;
const MAX_INPUT_PROPERTIES = 20000;


// ============================================
// UNSAFE INPUT DETECTION
// ============================================

export function containsUnsafeKeys(input) {
  if (input === null || typeof input !== "object") {
    return false;
  }

  const stack = [
    {
      value: input,
      depth: 0
    }
  ];

  const visited = new WeakSet();

  let propertyCount = 0;

  while (stack.length > 0) {
    const { value: current, depth } = stack.pop();

    if (depth > MAX_INPUT_DEPTH) {
      return true;
    }

    if (visited.has(current)) {
      continue;
    }

    visited.add(current);

    const keys = Object.keys(current);

    propertyCount += keys.length;

    if (propertyCount > MAX_INPUT_PROPERTIES) {
      return true;
    }

    for (const key of keys) {
      if (FORBIDDEN_KEYS.has(key)) {
        return true;
      }

      const value = current[key];

      if (
        value !== null &&
        typeof value === "object"
      ) {
        stack.push({
          value,
          depth: depth + 1
        });
      }
    }
  }

  return false;
}


// ============================================
// SECURE ZOD SCHEMA WRAPPER
// ============================================

export function secureInputSchema(schema) {
  return z.preprocess((input, ctx) => {
    if (containsUnsafeKeys(input)) {
      ctx.addIssue({
        code: "custom",
        message:
          "Input contains prohibited properties or exceeds complexity limits"
      });

      return z.NEVER;
    }

    return input;
  }, schema);
}