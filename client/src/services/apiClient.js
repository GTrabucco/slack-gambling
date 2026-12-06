import axios from "axios";

export const apiBaseUrl = import.meta.env.PROD ? "" : "http://localhost:5000";

const apiClient = axios.create({
  baseURL: apiBaseUrl,
});

export default apiClient;
