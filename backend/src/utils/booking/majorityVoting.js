export function calculateRequiredMajority(
    eligibleVoters
) {
    if (
        !Number.isSafeInteger(eligibleVoters) ||
        eligibleVoters < 1
    ) {
        throw new TypeError(
            "Eligible voter count must be a positive integer"
        );
    }

    return Math.floor(eligibleVoters / 2) + 1;
}


export function evaluateMajorityVoting({
    eligibleVoters,
    approvals = 0,
    rejections = 0,
    informationRequests = 0
}) {
    const requiredMajority =
        calculateRequiredMajority(eligibleVoters);

    const counts = [
        approvals,
        rejections,
        informationRequests
    ];

    if (
        counts.some(
            (count) =>
                !Number.isSafeInteger(count) ||
                count < 0
        )
    ) {
        throw new TypeError(
            "Invalid vote count"
        );
    }

    const totalVotes =
        approvals +
        rejections +
        informationRequests;

    if (totalVotes > eligibleVoters) {
        throw new RangeError(
            "Vote count exceeds eligible voters"
        );
    }

    const remainingVotes =
        eligibleVoters - totalVotes;

    let status = "pending";

    if (approvals >= requiredMajority) {
        status = "approved";
    } else if (rejections >= requiredMajority) {
        status = "rejected";
    } else if (
        informationRequests >= requiredMajority
    ) {
        status = "information_requested";
    } else if (
        Math.max(...counts) + remainingVotes <
        requiredMajority
    ) {
        status = "inconclusive";
    }

    return {
        status,
        finalized: status !== "pending",

        eligibleVoters,
        requiredMajority,

        approvals,
        rejections,
        informationRequests,

        totalVotes,
        remainingVotes
    };
}