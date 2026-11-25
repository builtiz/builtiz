import { BadRequestException, Controller, Get, HttpException, HttpStatus, Inject, NotFoundException, Query, Req } from '@nestjs/common';
import { LINK_PREVIEW_URL_MAX, type LinkPreview } from '@builtiz/contracts';
import { currentAccount } from './account.js';
import { LinkPreviews, TOO_MANY } from './link-previews.js';
import type { Networks } from './networks/social-accounts.js';
import { NETWORKS } from './tokens.js';

const NOT_A_WEB_ADDRESS = 'Builtiz makes a link preview only for web addresses that start with http:// or https://.';

@Controller('link-previews')
export class LinkPreviewsController {
  private readonly previews: LinkPreviews;

  constructor(@Inject(NETWORKS) networks: Networks) {
    // The same guarded client the networks use: it never reaches an address inside our own network.
    this.previews = new LinkPreviews(networks.base.http);
  }

  /**
   * The card a network shows under `?url=`: site, title, description and a small picture. A page that cannot be
   * read, or gives nothing to show, answers 404 with a sentence; the composer then shows no card. Past 30 new
   * pages a minute for one account, or while the server reads many pages at once, a new page answers 429 (the
   * composer again shows no card); an answer already kept still comes back.
   */
  @Get()
  async read(@Req() request: object, @Query('url') url: unknown): Promise<LinkPreview> {
    // Signed in, like every route here: the guard has checked it. Reads are counted per account.
    const accountId = currentAccount(request);
    if (typeof url !== 'string' || url === '') throw new BadRequestException(NOT_A_WEB_ADDRESS);
    if (url.length > LINK_PREVIEW_URL_MAX) {
      throw new BadRequestException(`This address is too long for a link preview. Send at most ${LINK_PREVIEW_URL_MAX.toLocaleString('en-US')} characters.`);
    }
    let address: URL;
    try {
      address = new URL(url);
    } catch {
      throw new BadRequestException(NOT_A_WEB_ADDRESS);
    }
    if (address.protocol !== 'https:' && address.protocol !== 'http:') throw new BadRequestException(NOT_A_WEB_ADDRESS);
    address.hash = '';
    const preview = await this.previews.preview(address, accountId);
    if (preview === TOO_MANY) {
      throw new HttpException({ message: 'Builtiz is reading many pages right now, so there is no link preview. Try again in 1 minute.' }, HttpStatus.TOO_MANY_REQUESTS);
    }
    if (!preview) throw new NotFoundException("Builtiz couldn't read this page, so there is no link preview.");
    return preview;
  }
}
