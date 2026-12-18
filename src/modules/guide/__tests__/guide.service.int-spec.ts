import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { describeWithMongo, MongoTestContext } from 'src/test/mongo-test.helper';
import { GuideBlockType, GuideState } from '../enum/guide.enum';
import { GuideService } from '../guide.service';
import { GuideVersion, GuideVersionSchema } from '../schema/guide-version.schema';

const ADMIN = { userId: 'admin-1' };

const DRAFT = {
  blocks: [
    { type: GuideBlockType.Heading, text: { de: ' Bevor Sie beginnen ', en: 'Before you start' } },
    {
      type: GuideBlockType.Text,
      text: { de: '<p>Halten Sie Ihr <b>Ethikvotum</b> bereit.</p>', en: '<p onclick="x()">Have your vote ready.</p>' },
    },
    { type: GuideBlockType.List, items: [{ de: 'Eins', en: 'One' }], text: { de: 'ignored' } },
    { type: GuideBlockType.Note, text: { de: '<p>Wichtig<script>alert(1)</script></p>', en: '<p>Important</p>' } },
  ],
  statements: [{ text: { de: '<p>Ich bestätige.</p>', en: '<p>I confirm.</p>' } }],
};

/** The guide page and statements against a real database (FDPG-6): draft, release, versions, unique indexes. */
describeWithMongo(
  'GuideServiceIT',
  [MongooseModule.forFeature([{ name: GuideVersion.name, schema: GuideVersionSchema }]), GuideService],
  (getContext) => {
    let context: MongoTestContext;
    let service: GuideService;
    let model: Model<GuideVersion>;

    beforeEach(async () => {
      context = getContext();
      service = context.app.get(GuideService);
      model = context.app.get(getModelToken(GuideVersion.name));
      await model.deleteMany({});
      await model.syncIndexes();
    });

    it('answers 404 before anything is saved or released', async () => {
      await expect(service.getCurrent()).rejects.toThrow(NotFoundException);
      await expect(service.getDraft()).rejects.toThrow(NotFoundException);
      await expect(service.deployDraft(ADMIN)).rejects.toThrow(NotFoundException);
      await expect(service.discardDraft()).rejects.toThrow(NotFoundException);
    });

    it('cleans the texts, generates statement ids and keeps one draft', async () => {
      const first = await service.saveDraft(DRAFT, ADMIN);

      expect(first.state).toBe(GuideState.Draft);
      expect(first.basedOnVersion).toBeUndefined();
      expect(first.blocks).toEqual([
        { type: GuideBlockType.Heading, text: { de: 'Bevor Sie beginnen', en: 'Before you start' } },
        {
          type: GuideBlockType.Text,
          text: { de: '<p>Halten Sie Ihr <strong>Ethikvotum</strong> bereit.</p>', en: '<p>Have your vote ready.</p>' },
        },
        { type: GuideBlockType.List, items: [{ de: 'Eins', en: 'One' }] },
        { type: GuideBlockType.Note, text: { de: '<p>Wichtig</p>', en: '<p>Important</p>' } },
      ]);
      const [statement] = first.statements;
      expect(statement.statementId).toMatch(/^[0-9a-f-]{36}$/);
      expect(first.problems).toEqual([]);

      // A second save replaces the content; the statement keeps its id when it is sent back.
      const second = await service.saveDraft(
        { blocks: [], statements: [{ statementId: statement.statementId, text: { de: '<p>Neu</p>' } }] },
        ADMIN,
      );
      expect(second.blocks).toEqual([]);
      expect(second.statements).toEqual([{ statementId: statement.statementId, text: { de: '<p>Neu</p>' } }]);
      expect(second.problems).toEqual([
        expect.objectContaining({ level: 'ERROR', code: 'MISSING_LANGUAGE', statement: 1, language: 'en' }),
      ]);
      expect(await model.countDocuments({ state: GuideState.Draft })).toBe(1);
    });

    it('refuses an unknown statement id, an id used twice and a text over the limit', async () => {
      await expect(
        service.saveDraft(
          { blocks: [], statements: [{ statementId: '1b4e28ba-2fa1-11d2-883f-0016d3cca427', text: {} }] },
          ADMIN,
        ),
      ).rejects.toThrow('unknown statement id');

      const draft = await service.saveDraft(DRAFT, ADMIN);
      const id = draft.statements[0].statementId;
      await expect(
        service.saveDraft(
          {
            blocks: [],
            statements: [
              { statementId: id, text: { de: 'a' } },
              { statementId: id, text: { de: 'b' } },
            ],
          },
          ADMIN,
        ),
      ).rejects.toThrow('used twice');
      await expect(
        service.saveDraft({ blocks: [], statements: [{ text: { de: `<p>${'x'.repeat(1001)}</p>` } }] }, ADMIN),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.saveDraft(
          { blocks: [{ type: GuideBlockType.Heading, text: { en: 'x'.repeat(1001) } }], statements: [] },
          ADMIN,
        ),
      ).rejects.toThrow('longer than 1000');
    });

    it('releases the draft as version 1, 2, … and keeps every released version unchanged', async () => {
      const draft = await service.saveDraft(DRAFT, ADMIN);
      const statementId = draft.statements[0].statementId;

      const v1 = await service.deployDraft(ADMIN);
      expect(v1).toEqual(expect.objectContaining({ state: GuideState.Released, version: 1 }));
      expect(v1.releasedAt).toBeInstanceOf(Date);
      await expect(service.getDraft()).rejects.toThrow(NotFoundException);
      expect((await service.getCurrent()).version).toBe(1);

      const next = await service.saveDraft(
        { blocks: DRAFT.blocks, statements: [{ statementId, text: { de: '<p>Geändert</p>', en: '<p>Changed</p>' } }] },
        ADMIN,
      );
      expect(next.basedOnVersion).toBe(1);
      // Researchers still read version 1 while Admin edits.
      expect((await service.getCurrent()).statements[0].text.en).toBe('<p>I confirm.</p>');

      const v2 = await service.deployDraft(ADMIN);
      expect(v2.version).toBe(2);
      const current = await service.getCurrent();
      expect(current.version).toBe(2);
      expect(current.statements).toEqual([{ statementId, text: { de: '<p>Geändert</p>', en: '<p>Changed</p>' } }]);
      const stored = await model.findOne({ version: 1 }).lean();
      expect(stored.statements[0].text.en).toBe('<p>I confirm.</p>');
      expect(stored.releasedBy).toBe(ADMIN.userId);
    });

    it('refuses to release a draft with errors and names them', async () => {
      await service.saveDraft(
        { blocks: [{ type: GuideBlockType.Text, text: { de: '<p><br></p>' } }], statements: [] },
        ADMIN,
      );

      const error = await service.deployDraft(ADMIN).catch((e) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.getResponse().problems).toEqual([expect.objectContaining({ code: 'EMPTY_BLOCK', block: 1 })]);
      expect(await model.countDocuments({ state: GuideState.Released })).toBe(0);
    });

    it('refuses a release when the draft changed after it was checked', async () => {
      await service.saveDraft(DRAFT, ADMIN);
      const withFindCurrent = service as unknown as { findCurrent: () => Promise<GuideVersion | null> };
      const findCurrent = withFindCurrent.findCurrent.bind(service);
      // A save lands between the check and the release.
      jest.spyOn(withFindCurrent, 'findCurrent').mockImplementationOnce(async () => {
        await model.updateOne(
          { state: GuideState.Draft },
          { $set: { blocks: [], updatedAt: new Date(Date.now() + 1000) } },
          { timestamps: false },
        );
        return findCurrent();
      });

      await expect(service.deployDraft(ADMIN)).rejects.toThrow(ConflictException);
      expect(await model.countDocuments({ state: GuideState.Draft })).toBe(1);
      expect(await model.countDocuments({ state: GuideState.Released })).toBe(0);
    });

    it('lets the database refuse a second draft and a version number twice', async () => {
      await model.create({ state: GuideState.Draft, blocks: [], statements: [] });
      await expect(model.create({ state: GuideState.Draft, blocks: [], statements: [] })).rejects.toThrow(/E11000/);
      await model.create({ state: GuideState.Released, version: 1, blocks: [], statements: [] });
      await expect(
        model.create({ state: GuideState.Released, version: 1, blocks: [], statements: [] }),
      ).rejects.toThrow(/E11000/);
    });

    it('discards the draft and leaves the released version', async () => {
      await service.saveDraft(DRAFT, ADMIN);
      await service.deployDraft(ADMIN);
      await service.saveDraft({ blocks: [], statements: [] }, ADMIN);

      await service.discardDraft();

      await expect(service.getDraft()).rejects.toThrow(NotFoundException);
      expect((await service.getCurrent()).version).toBe(1);
    });

    it('checks a hand-in against the newest version', async () => {
      const draft = await service.saveDraft(DRAFT, ADMIN);
      await service.deployDraft(ADMIN);
      const statementId = draft.statements[0].statementId;

      await expect(service.confirmFinalCheck({ guideVersion: 1, confirmedStatementIds: [] })).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        service.confirmFinalCheck({ guideVersion: 1, confirmedStatementIds: [statementId] }),
      ).resolves.toEqual({
        guideVersion: 1,
        statements: [{ statementId, text: { de: '<p>Ich bestätige.</p>', en: '<p>I confirm.</p>' } }],
        dataSources: [],
      });

      await service.saveDraft(DRAFT, ADMIN);
      await service.deployDraft(ADMIN);
      await expect(
        service.confirmFinalCheck({ guideVersion: 1, confirmedStatementIds: [statementId] }),
      ).rejects.toThrow(ConflictException);
    });
  },
);
