// 邮件发送抽象：console（开发）与 smtp（线上）
import { IS_PROD } from '../config.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/** 开发用：只打印到日志，不真的发信 */
export function createConsoleMailer(): Mailer {
  return {
    async send(message) {
      console.info(
        `[mailer:console] to=${message.to} subject=${message.subject}\n${message.text}`,
      );
    },
  };
}

/**
 * 线上用：SMTP。
 * 依赖 nodemailer（阶段 2 加入），此处保持接口稳定，未配置时回落到 console。
 */
export function createSmtpMailer(): Mailer {
  const host = process.env.SMTP_HOST;
  const port = Number.parseInt(process.env.SMTP_PORT ?? '465', 10);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM ?? user ?? 'no-reply@and888.cn';

  if (!host || !user || !pass) {
    console.warn('[mailer] SMTP 未配置完整，回落到 console driver');
    return createConsoleMailer();
  }

  // 动态导入，避免开发环境强依赖
  let transporterPromise: Promise<import('nodemailer').Transporter> | null = null;
  const getTransporter = async () => {
    if (!transporterPromise) {
      transporterPromise = import('nodemailer').then((mod) =>
        mod.default.createTransport({
          host,
          port,
          secure: port === 465,
          auth: { user, pass },
        }),
      );
    }
    return transporterPromise;
  };

  return {
    async send(message) {
      const transporter = await getTransporter();
      await transporter.sendMail({
        from,
        to: message.to,
        subject: message.subject,
        text: message.text,
      });
    },
  };
}

export function createMailer(): Mailer {
  const driver = process.env.MAIL_DRIVER ?? (IS_PROD ? 'smtp' : 'console');
  return driver === 'smtp' ? createSmtpMailer() : createConsoleMailer();
}
