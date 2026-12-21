import axios from "axios";

const DEFAULT_ML_SERVICE_URL = process.env.ML_SERVICE_URL || "http://127.0.0.1:8000";

const scoreCache = new Map<string, any>();

export interface ScreenOptions {
    mlBaseUrl?: string;
    bypassCache?: boolean;
    retries?: number;
}

export const screenCandidate = async (
    resumeUrl: string,
    requirements: any,
    options: ScreenOptions = {},
) => {
    if (!options.bypassCache && scoreCache.has(resumeUrl)) {
        return scoreCache.get(resumeUrl);
    }

    const targetUrl = (options.mlBaseUrl || DEFAULT_ML_SERVICE_URL).replace(/\/+$/, "");
    const maxRetries = options.retries ?? 3;
    let lastErr: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            const response = await axios.post(`${targetUrl}/api/ml/score`, {
                resume_url: resumeUrl,
                requirements,
            });
            scoreCache.set(resumeUrl, response.data);
            return response.data;
        } catch (error: any) {
            lastErr = error;
            console.error(
                `ML Service Error (attempt ${attempt + 1}):`,
                error?.response?.data || error.message,
            );
        }
    }

    throw new Error(`Failed to screen candidate using ML Service: ${String(lastErr)}`);
};

export const screenBatch = async (
    items: Array<{ resumeUrl: string; requirements: any }>,
    options: ScreenOptions = {},
) => {
    return Promise.all(
        items.map((item) => screenCandidate(item.resumeUrl, item.requirements, options)),
    );
};
