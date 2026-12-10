// 统一业务错误：路由里 throw new ApiError(status, code, message)
export class ApiError extends Error {
  status: number;
  code: string;
  /** 附带字段，例如 REJECTED 时带 review_note */
  extra?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    if (extra) this.extra = extra;
  }
}

export const Errors = {
  unauthorized: () => new ApiError(401, 'UNAUTHORIZED', '请先登录'),
  forbidden: (message = '没有权限执行该操作') => new ApiError(403, 'FORBIDDEN', message),
  notFound: (message = '资源不存在') => new ApiError(404, 'NOT_FOUND', message),
  conflict: (message: string, code = 'CONFLICT') => new ApiError(409, code, message),
  tooMany: (message = '操作过于频繁，请稍后再试') => new ApiError(429, 'RATE_LIMITED', message),
  badRequest: (message: string, code = 'BAD_REQUEST') => new ApiError(400, code, message),
};
