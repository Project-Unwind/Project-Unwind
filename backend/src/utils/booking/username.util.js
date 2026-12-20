
import { randomInt } from "node:crypto";

import {
    isExpertUsernameAvailable
} from "../../models/booking/expert.model.js";


// ============================================
// USERNAME CONFIGURATION
// ============================================

export const EXPERT_USERNAME_CONFIG = Object.freeze({
    SUFFIX_LENGTH: 3,
    MAX_LENGTH: 80,
    MIN_LENGTH: 3,
    MAX_GENERATION_ATTEMPTS: 30,
    ALPHABET: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    FALLBACK_NAME: "expert"
});


// ============================================
// PROFESSIONAL TITLES
// ============================================

const PROFESSIONAL_TITLES = new Set([
    "dr",
    "doctor",
    "mr",
    "mrs",
    "ms",
    "miss",
    "prof",
    "professor",
    "shri",
    "smt"
]);


// ============================================
// NORMALIZE EXPERT NAME
// ============================================

export const normalizeExpertName = (name) => {
    if (
        typeof name !== "string" ||
        !name.trim()
    ) {
        return EXPERT_USERNAME_CONFIG.FALLBACK_NAME;
    }

    const normalized = name
        .normalize("NFKD")
        .replace(/\p{M}/gu, "")
        .trim()
        .toLowerCase();

    const nameParts = normalized
        .split(/[\s.]+/)
        .filter(Boolean);

    const firstName = nameParts.find(
        (part) => !PROFESSIONAL_TITLES.has(part)
    );

    if (!firstName) {
        return EXPERT_USERNAME_CONFIG.FALLBACK_NAME;
    }

    let cleanedName = firstName
        .replace(/[^a-z0-9]/g, "")
        .replace(/^[0-9]+/, "");

    if (!cleanedName) {
        cleanedName =
            EXPERT_USERNAME_CONFIG.FALLBACK_NAME;
    }

    const maxBaseLength =
        EXPERT_USERNAME_CONFIG.MAX_LENGTH -
        EXPERT_USERNAME_CONFIG.SUFFIX_LENGTH -
        1;

    return cleanedName.slice(0, maxBaseLength);
};


// ============================================
// GENERATE RANDOM UPPERCASE SUFFIX
// ============================================

export const generateUsernameSuffix = () => {
    const {
        ALPHABET,
        SUFFIX_LENGTH
    } = EXPERT_USERNAME_CONFIG;

    let suffix = "";

    for (let i = 0; i < SUFFIX_LENGTH; i++) {
        suffix += ALPHABET[
            randomInt(0, ALPHABET.length)
        ];
    }

    return suffix;
};


// ============================================
// VALIDATE EXPERT USERNAME FORMAT
// ============================================

export const isValidExpertUsername = (username) => {
    return (
        typeof username === "string" &&
        /^[A-Za-z][A-Za-z0-9_]{2,79}$/.test(username)
    );
};


// ============================================
// GENERATE EXPERT USERNAME CANDIDATE
// ============================================

export const generateExpertUsername = (name) => {
    const baseName = normalizeExpertName(name);
    const suffix = generateUsernameSuffix();

    const username = `${baseName}_${suffix}`;

    if (!isValidExpertUsername(username)) {
        throw new Error(
            "Generated expert username is invalid"
        );
    }

    return username;
};


// ============================================
// GENERATE AVAILABLE EXPERT USERNAME
// ============================================

export const generateUniqueExpertUsername = async (
    name,
    db,
    checkAvailability = isExpertUsernameAvailable
) => {
    const attemptedUsernames = new Set();

    for (
        let attempt = 0;
        attempt <
            EXPERT_USERNAME_CONFIG.MAX_GENERATION_ATTEMPTS;
        attempt++
    ) {
        const username =
            generateExpertUsername(name);

        const normalizedUsername =
            username.toLowerCase();

        if (
            attemptedUsernames.has(normalizedUsername)
        ) {
            continue;
        }

        attemptedUsernames.add(normalizedUsername);

        const available = await checkAvailability(
            username,
            db
        );

        if (available) {
            return username;
        }
    }

    throw new Error(
        "Unable to generate an available expert username"
    );
};
