import type { ExtractionCallback } from '../contracts.js';
import type { VirtualClock } from './clock.js';
import type { CaseData } from './data.js';

/**
 * Fake AI extractor. It reads a document the client uploaded and calls back with
 * suggested answers. Slow (tens of seconds to minutes), and its callbacks can repeat.
 *
 *   ai.extract('doc_payslip_2026_09_05')                  one callback after 45 s
 *   ai.extract('doc_payslip_2026_09_05', [30_000, 95_000]) the same callback twice
 */
export class FakeAiExtractor {
  readonly callbacks: ExtractionCallback[] = [];
  private counter = 0;

  constructor(
    private readonly clock: VirtualClock,
    private readonly caseData: CaseData,
    private readonly deliver: (callback: ExtractionCallback) => Promise<void>,
  ) {}

  extract(documentId: string, delaysMs: number[] = [45_000]): string {
    const document = this.caseData.documents.find((d) => d.documentId === documentId);
    if (!document) {
      const known = this.caseData.documents.map((d) => d.documentId).join(', ');
      throw new Error(`Unknown document ${documentId}. Known: ${known}`);
    }
    this.counter += 1;
    const extractionId = `extraction_${String(this.counter).padStart(3, '0')}`;
    delaysMs.forEach((delay, attempt) => {
      const label = `ai: callback ${extractionId} for ${document.documentName}${attempt > 0 ? ` (repeat ${attempt})` : ''}`;
      this.clock.schedule(delay, label, async () => {
        const callback: ExtractionCallback = {
          extractionId,
          caseId: this.caseData.caseId,
          documentId: document.documentId,
          documentName: document.documentName,
          completedAt: this.clock.nowIso(),
          suggestions: structuredClone(document.extraction),
        };
        this.callbacks.push(callback);
        await this.deliver(structuredClone(callback));
      });
    });
    return extractionId;
  }
}
