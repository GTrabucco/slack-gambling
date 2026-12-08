import apiClient from "./apiClient";

const pickService = {
    getSharpReport: async (season) => {
        const params = {};
        if (season && season !== 'All') params.season = season;
        return apiClient.get('/api/sharp-report', { params });
    },

    getLazyTaxReport: async (season) => {
        const params = {};
        if (season && season !== 'All') params.season = season;
        return apiClient.get('/api/lazy-tax-report', { params });
    },

    getBeatTheCloseReport: async (season) => {
        const params = {};
        if (season && season !== 'All') params.season = season;
        return apiClient.get('/api/beat-the-close-report', { params });
    },

    getWorstBeatsReport: async (season) => {
        const params = {};
        if (season && season !== 'All') params.season = season;
        return apiClient.get('/api/worst-beats-report', { params });
    },

    getPickHistory: async (username, season) => {
        const params = {};

        if (username !== "All" && username != null) {
            params.username = username;
        }

        if (season != null) {
            params.season = season;
        }

        return apiClient.get("/api/get-pick-history", { params });
    },

    getWeeklyPicks: async (username) => {
        const params = {};

        if (username != null) {
            params.username = username;
        }

        return apiClient.get("/api/get-weekly-picks", { params });
    },

    submitPick: async (pick) => {
        return apiClient.post("/api/submit-picks", pick);
    },

    removePick: async (pick) => {
        return apiClient.post("/api/remove-pick", pick);
    },

    adminDeletePick: async (id) => {
        return apiClient.delete(`/api/picks/${id}`);
    },

    adminCreatePick: async (pick) => {
        return apiClient.post("/api/admin/picks", pick);
    },

    updatePickHistory: async (id, result, season) => {
        const body = { id };
        if (result !== undefined) body.result = result;
        if (season !== undefined) body.season = season;
        return apiClient.post("/api/update-pick-history", body);
    },
}

export default pickService;
