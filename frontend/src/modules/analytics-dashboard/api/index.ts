/**
 * Analytics dashboard API layer.
 * Wraps the apiClient methods related to analytics.
 */

import { apiClient } from '@/lib/api-client';

export const analyticsApi = {
  getSurrogateModels: apiClient.getSurrogateModels,
  trainSurrogateModel: apiClient.trainSurrogateModel,
  getSensitivityAnalysis: apiClient.getSensitivityAnalysis,
};
