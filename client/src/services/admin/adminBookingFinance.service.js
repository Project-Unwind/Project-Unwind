import api from "../api";

const BASE = "/admin/booking/payments";

async function get(path, params, signal) {

    const response = await api.get(
        `${BASE}${path}`,
        { params, signal }
    );

    return response.data.data;

}

async function post(path, payload) {

    const response = await api.post(
        `${BASE}${path}`,
        payload
    );

    return response.data.data;

}

const id = value => encodeURIComponent(value);


// ADVANCE PAYMENTS

export const getPendingPayments = (params, signal) =>
    get("", params, signal);

export async function getPaymentProof(paymentId, signal) {

    const response = await api.get(
        `${BASE}/${id(paymentId)}/proof`,
        {
            responseType: "blob",
            signal
        }
    );

    return response.data;

}

export const approvePayment = (paymentId, payload) =>
    post(`/${id(paymentId)}/approve`, payload);

export const rejectPayment = (paymentId, payload) =>
    post(`/${id(paymentId)}/reject`, payload);


// REFUNDS

export const getRefunds = (params, signal) =>
    get("/refunds", params, signal);

export const beginRefund = refundId =>
    post(`/refunds/${id(refundId)}/begin`, {
        confirmProcessing: true
    });

export const verifyRefund = (refundId, payload) =>
    post(`/refunds/${id(refundId)}/verify`, payload);


// EXPERT SETTLEMENTS

export const getSettlements = (params, signal) =>
    get("/settlements", params, signal);

export const approveSettlement = settlementId =>
    post(`/settlements/${id(settlementId)}/approve`, {
        confirmApproval: true
    });

export const beginSettlement = settlementId =>
    post(`/settlements/${id(settlementId)}/begin`, {
        confirmProcessing: true
    });

export const verifySettlement = (settlementId, payload) =>
    post(`/settlements/${id(settlementId)}/verify`, payload);