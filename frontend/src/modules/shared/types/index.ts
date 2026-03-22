/**
 * Shared TypeScript types — re-exported from original paths.
 */

export type {
  Simulation,
  SimulationCreate,
  SimulationUpdate,
  SimulationStatus,
  MaterialProperties,
  BoundaryCondition,
  BoundaryConditions,
  SolverSettings,
  GeometryParameters,
} from '@/types/simulation';

export type {
  SurrogateModel,
  SensitivityParameter,
  SensitivityResult,
  PredictionRequest,
  PredictionResponse,
} from '@/types/analytics';

export type {
  ConnectionState,
  WSMessage,
  ProgressPayload,
  FieldPayload,
  NotificationType,
  NotificationPayload,
  LogEntryPayload,
  UseWebSocketOptions,
  UseWebSocketReturn,
} from '@/types/websocket';
