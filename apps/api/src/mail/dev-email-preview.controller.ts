import { Controller, Get, Header, NotFoundException, Param, Query, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../auth/decorators';
import type { AppEnv } from '../config/env.validation';
import { MailService } from './mail.service';
import { isTemplateName, TEMPLATE_NAMES, type TemplateName } from './templates';
import { renderSample } from './templates/samples';

/**
 * Development only: GET /api/dev/email-preview/<template> renders the sample data
 * (?format=text for the plain-text part). Answers 404 in production.
 */
@ApiExcludeController()
@Public()
@Controller('dev/email-preview')
export class DevEmailPreviewController {
  constructor(
    private readonly mail: MailService,
    private readonly config: ConfigService<AppEnv, true>,
  ) {}

  private assertDev(): void {
    if (this.config.get('NODE_ENV', { infer: true }) === 'production')
      throw new NotFoundException();
  }

  @Get()
  @Header('Content-Type', 'text/html; charset=utf-8')
  index(): string {
    this.assertDev();
    const items = TEMPLATE_NAMES.map(
      (n) =>
        `<li><a href="email-preview/${n}">${n}</a> · <a href="email-preview/${n}?format=text">text</a></li>`,
    ).join('');
    return `<!doctype html><meta charset="utf-8"><title>Email previews</title><h1>Email previews</h1><ul>${items}</ul>`;
  }

  @Get(':template')
  preview(
    @Param('template') template: string,
    @Query('format') format: string | undefined,
    @Res() res: Response,
  ): void {
    this.assertDev();
    if (!isTemplateName(template)) throw new NotFoundException(`Unknown template "${template}"`);
    const name: TemplateName = template;
    const rendered = renderSample(name, this.mail.context());
    // Inline styles only; nothing from the sample can run script.
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    if (format === 'text') {
      res
        .type('text/plain; charset=utf-8')
        .send(`Subject: ${rendered.subject}\n\n${rendered.text}`);
    } else {
      res.type('text/html; charset=utf-8').send(rendered.html);
    }
  }
}
