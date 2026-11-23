import {
  type ArgumentsHost,
  Body,
  Catch,
  Controller,
  type ExceptionFilter,
  Get,
  Inject,
  Param,
  PayloadTooLargeException,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { HrGuard, SignedInGuard } from '../auth/hr.guard';
import { CurrentPrincipal, type Principal } from '../auth/principal';
import { inlineDisposition } from './content-disposition';
import { MAX_DOCUMENT_BYTES, tooLarge, type UploadInput } from './document.validation';
import { DocumentsService } from './documents.service';

type Reply = { status(code: number): Reply; json(body: unknown): void; set(headers: Record<string, string>): void };

/** The multipart parser stops at the size limit with a bare 413; answer with the same body as the validator. */
@Catch(PayloadTooLargeException)
class FileTooLargeFilter implements ExceptionFilter {
  catch(_: PayloadTooLargeException, host: ArgumentsHost) {
    const error = tooLarge();
    host.switchToHttp().getResponse<Reply>().status(error.getStatus()).json(error.getResponse());
  }
}

@Controller('employees/:id/documents')
export class DocumentsController {
  constructor(@Inject(DocumentsService) private readonly documents: DocumentsService) {}

  @Get()
  @UseGuards(SignedInGuard)
  list(@CurrentPrincipal() p: Principal, @Param('id') id: string) {
    return this.documents.list(p, id);
  }

  @Get(':docId/content')
  @UseGuards(SignedInGuard)
  async content(
    @CurrentPrincipal() p: Principal,
    @Param('id') id: string,
    @Param('docId') docId: string,
    @Res({ passthrough: true }) res: Reply,
  ) {
    const doc = await this.documents.content(p, id, docId);
    res.set({
      'Content-Type': doc.contentType,
      'Content-Disposition': inlineDisposition(doc.fileName),
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(doc.content);
  }

  /** The guard runs before the interceptor, so a refused caller's bytes are never read. */
  @Post()
  @UseGuards(HrGuard)
  @UseFilters(FileTooLargeFilter)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_DOCUMENT_BYTES } }))
  upload(
    @CurrentPrincipal() p: Principal,
    @Param('id') id: string,
    @UploadedFile() file: UploadInput['file'],
    @Body('documentType') documentType: unknown,
  ) {
    return this.documents.upload(p, id, file, documentType);
  }
}
