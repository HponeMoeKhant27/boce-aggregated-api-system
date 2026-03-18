export interface BoceRawRegionResult {
  node_name?: string | null;
  http_code?: number | string | null;
  remote_ip?: string | null;
  time_total?: number | string | null;
  [key: string]: unknown;
}

export interface BoceRawCreateTaskData {
  id?: string | number | null;
  taskId?: string | number | null;
  task_id?: string | number | null;
  [key: string]: unknown;
}

export interface BoceRawCreateTaskResponse {
  error_code?: number | string;
  error?: string;
  code?: number | string;
  message?: string;
  requestId?: string;
  data?: BoceRawCreateTaskData | string | number | null;
  id?: string | number | null;
  taskId?: string | number | null;
  task_id?: string | number | null;
  [key: string]: unknown;
}

export interface BoceCreateTaskRequest {
  node_ids: string[];
  host: string;
  node_type?: string;
}

export interface BoceRawTaskResultResponse {
  error_code?: number | string;
  error?: string;
  code?: number | string;
  message?: string;
  requestId?: string;
  done?: boolean | number | string | null;
  list?: BoceRawRegionResult[];
  max_node?: number | string | null;
  [key: string]: unknown;
}

export interface BoceRawBalanceResponse {
  error_code?: number | string;
  error?: string;
  code?: number | string;
  message?: string;
  requestId?: string;
  data?: Record<string, unknown> | null;
  balance?: number | string | null;
  point?: number | string | null;
  availablePoint?: number | string | null;
  available_point?: number | string | null;
  availableBalance?: number | string | null;
  available_balance?: number | string | null;
  money?: number | string | null;
  amount?: number | string | null;
  [key: string]: unknown;
}
