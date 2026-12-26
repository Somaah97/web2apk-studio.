import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodError, ZodType } from 'zod';

export class InputError extends HttpException {
  constructor(message: string, field?: string) {
    super({ message, field }, 400);
  }
}

export function parse<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const issue = (result.error as ZodError).issues[0];
  throw new InputError(issue.message, String(issue.path[0] ?? ''));
}

@Catch()
export class ArabicErrors implements ExceptionFilter {
  private readonly log = new Logger('Http');

  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request>();
    if (res.headersSent) return res.end();

    const status = error instanceof HttpException ? error.getStatus() : ((error as { status?: number })?.status ?? 500);
    if (status >= 500 && !(error instanceof HttpException)) {
      // Path and error only: bodies may hold passwords.
      this.log.error(`${req.method} ${req.path}: ${error instanceof Error ? error.stack : error}`);
    }
    const defaults: Record<number, string> = {
      401: 'سجّل الدخول أولًا',
      404: 'العنصر غير موجود',
      413: 'حجم الملف كبير',
      429: 'محاولات كثيرة، انتظر دقيقة ثم حاول مرة أخرى',
    };
    const body = error instanceof HttpException ? error.getResponse() : null;
    const own = body && typeof body === 'object' ? (body as { message?: unknown; field?: string }) : null;
    const arabic = typeof own?.message === 'string' && /[\u0600-\u06ff]/.test(own.message) ? own.message : null;
    res.status(status).json({
      message: arabic ?? defaults[status] ?? (status < 500 ? 'الطلب غير صحيح' : 'صار خطأ غير متوقع، حاول مرة أخرى'),
      field: own?.field || undefined,
    });
  }
}
