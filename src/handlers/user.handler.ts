import { SessionState, type User } from '@prisma/client';
import { LIMITS } from '../config/constants';
import type { FileRef, PhotoRef } from '../security/input';
import { mainMenuKeyboard } from '../keyboards/menu.keyboard';
import { ticketListKeyboard } from '../keyboards/list.keyboard';
import { userTicketKeyboardFor } from '../keyboards/ticket-card.keyboard';
import { MSG } from '../messages/common.messages';
import { draftCard, userTicketCard } from '../messages/ticket.messages';
import type { BranchRepository } from '../repositories/branch.repository';
import type { CategoryRepository } from '../repositories/category.repository';
import type { DepartmentRepository } from '../repositories/department.repository';
import { cb, type UserListKind } from '../security/callback-data';
import { descriptionSchema, parseInput, roomSchema } from '../security/input';
import type { SessionService } from '../services/session.service';
import type { TicketService } from '../services/ticket.service';
import type { Responder } from '../bot/types';
import type { Screen } from '../types/messenger';
import type { PrismaClient } from '@prisma/client';

const CANCEL_ROW = [{ text: '✖️ Отмена', payload: cb.userCancel }];

export class UserHandler {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly tickets: TicketService,
    private readonly sessions: SessionService,
    private readonly branches: BranchRepository,
    private readonly categories: CategoryRepository,
    private readonly departments: DepartmentRepository,
  ) {}

  menuScreen(user: User): Screen {
    return { text: MSG.menuTitle(user.displayName), keyboard: mainMenuKeyboard(user) };
  }

  async showMenu(user: User, res: Responder): Promise<void> {
    await this.sessions.reset(user);
    await res.show(this.menuScreen(user));
  }

  async startCreate(user: User, res: Responder): Promise<void> {
    const categories = await this.categories.listActive(this.prisma);
    await this.sessions.set(user, SessionState.SELECT_CATEGORY, {});
    await res.show({
      text: MSG.pickCategory,
      keyboard: [...categories.map((c) => [{ text: c.name, payload: cb.userCategory(c.id) }]), CANCEL_ROW],
    });
  }

  async selectCategory(user: User, categoryId: number, res: Responder): Promise<void> {
    const session = await this.sessions.get(user);
    if (session.state !== SessionState.SELECT_CATEGORY) return res.notify(MSG.invalidAction);
    const category = await this.categories.findActiveById(this.prisma, categoryId);
    if (!category) return res.notify(MSG.invalidAction);
    const branches = await this.branches.listActive(this.prisma);
    await this.sessions.set(user, SessionState.SELECT_BRANCH, { categoryId });
    await res.show({
      text: `Категория: ${category.name}\n\n${MSG.pickBranch}`,
      keyboard: [...branches.map((b) => [{ text: b.name, payload: cb.userBranch(b.id) }]), CANCEL_ROW],
    });
  }

  async selectBranch(user: User, branchId: number, res: Responder): Promise<void> {
    const session = await this.sessions.get(user);
    if (session.state !== SessionState.SELECT_BRANCH) return res.notify(MSG.invalidAction);
    const branch = await this.branches.findActiveById(this.prisma, branchId);
    if (!branch || !session.draft.categoryId) return res.notify(MSG.invalidAction);
    const category = await this.categories.findActiveById(this.prisma, session.draft.categoryId);
    const available = await this.departments.listActiveForBranch(this.prisma, branch.id);
    const selected = category && available.some((d) => d.id === category.departmentId) ? [category.departmentId] : [];
    await this.sessions.set(user, SessionState.SELECT_DEPARTMENTS, { ...session.draft, branchId: branch.id, departmentIds: selected });
    await this.showDepartmentPicker(user, res);
  }

  private async showDepartmentPicker(user: User, res: Responder): Promise<void> {
    const session = await this.sessions.get(user);
    if (session.state !== SessionState.SELECT_DEPARTMENTS || !session.draft.branchId) return res.notify(MSG.invalidAction);
    const departments = await this.departments.listActiveForBranch(this.prisma, session.draft.branchId);
    const selected = new Set(session.draft.departmentIds ?? []);
    await res.show({
      text: 'Выберите одно или несколько подразделений, которые должны участвовать в решении заявки:',
      keyboard: [
        ...departments.map((d) => [{ text: `${selected.has(d.id) ? '✅' : '◻️'} ${d.name}`, payload: cb.userDepartment(d.id) }]),
        [{ text: `Продолжить (${selected.size})`, payload: cb.userDepartmentsDone }],
        CANCEL_ROW,
      ],
    });
  }

  async toggleDepartment(user: User, departmentId: number, res: Responder): Promise<void> {
    const session = await this.sessions.get(user);
    if (session.state !== SessionState.SELECT_DEPARTMENTS || !session.draft.branchId) return res.notify(MSG.invalidAction);
    if (!(await this.departments.isAvailableAtBranch(this.prisma, departmentId, session.draft.branchId))) return res.notify(MSG.invalidAction);
    const selected = new Set(session.draft.departmentIds ?? []);
    if (selected.has(departmentId)) selected.delete(departmentId); else selected.add(departmentId);
    await this.sessions.set(user, SessionState.SELECT_DEPARTMENTS, { ...session.draft, departmentIds: [...selected] });
    await this.showDepartmentPicker(user, res);
  }

  async confirmDepartments(user: User, res: Responder): Promise<void> {
    const session = await this.sessions.get(user);
    if (session.state !== SessionState.SELECT_DEPARTMENTS || !session.draft.branchId) return res.notify(MSG.invalidAction);
    if (!session.draft.departmentIds?.length) return res.notify('Выберите хотя бы одно подразделение.');
    const branch = await this.branches.findActiveById(this.prisma, session.draft.branchId);
    await this.sessions.set(user, SessionState.ENTER_ROOM, session.draft);
    await res.show({ text: `Филиал: ${branch?.name ?? ''}\n\n${MSG.askRoom}`, keyboard: [CANCEL_ROW] });
  }

  async onText(user: User, text: string, images: PhotoRef[], files: FileRef[], hasOtherMedia: boolean, res: Responder): Promise<boolean> {
    const session = await this.sessions.get(user);
    if (session.state === SessionState.ENTER_ROOM) {
      const room = parseInput(roomSchema, text);
      if (!room.ok) {
        await res.show({ text: `${room.error}\n\n${MSG.askRoom}`, keyboard: [CANCEL_ROW] });
        return true;
      }
      await this.sessions.set(user, SessionState.ENTER_DESCRIPTION, { ...session.draft, room: room.value });
      await res.show({ text: MSG.askDescription, keyboard: [CANCEL_ROW] });
      return true;
    }
    if (session.state === SessionState.ENTER_DESCRIPTION) {
      const known = session.draft.photos ?? [];
      const fresh = images.filter((i) => !known.some((k) => k.token === i.token));
      const photos = [...known, ...fresh].slice(0, LIMITS.MAX_PHOTOS);
      const overflow = known.length + fresh.length > LIMITS.MAX_PHOTOS;
      const knownFiles = session.draft.files ?? [];
      const freshFiles = files.filter((f) => !knownFiles.some((k) => k.token === f.token));
      const savedFiles = [...knownFiles, ...freshFiles].slice(0, LIMITS.MAX_FILES);
      const fileOverflow = knownFiles.length + freshFiles.length > LIMITS.MAX_FILES;
      const draftWithPhotos = { ...session.draft, photos, files: savedFiles };
      if (!text) {
        // Только фото (или неподдерживаемое вложение) — копим и просим описание.
        await this.sessions.set(user, SessionState.ENTER_DESCRIPTION, draftWithPhotos);
        const notes = [photos.length > 0 ? MSG.photoAdded(photos.length) : MSG.askDescription];
        if (overflow) notes.push(MSG.photoLimit);
        if (savedFiles.length > 0) notes.push(MSG.fileAdded(savedFiles.length));
        if (fileOverflow) notes.push(MSG.fileLimit);
        if (hasOtherMedia) notes.push(MSG.onlyImages);
        await res.show({ text: notes.join('\n'), keyboard: [CANCEL_ROW] });
        return true;
      }
      const description = parseInput(descriptionSchema, text);
      if (!description.ok) {
        await this.sessions.set(user, SessionState.ENTER_DESCRIPTION, draftWithPhotos);
        await res.show({ text: `${description.error}\n\n${MSG.askDescription}`, keyboard: [CANCEL_ROW] });
        return true;
      }
      await this.sessions.set(user, SessionState.CONFIRM, { ...draftWithPhotos, description: description.value });
      await this.showConfirm(user, res);
      return true;
    }
    return false;
  }

  private async showConfirm(user: User, res: Responder): Promise<void> {
    const { draft } = await this.sessions.get(user);
    const branch = draft.branchId ? await this.branches.findActiveById(this.prisma, draft.branchId) : null;
    const category = draft.categoryId ? await this.categories.findActiveById(this.prisma, draft.categoryId) : null;
    const departments = draft.departmentIds?.length
      ? await this.prisma.department.findMany({ where: { id: { in: draft.departmentIds } }, orderBy: { sortOrder: 'asc' } })
      : [];
    if (!branch || !category || !draft.room || !draft.description || departments.length === 0) {
      await this.startCreate(user, res);
      return;
    }
    await res.show({
      text: draftCard(category.name, branch.name, draft.room, draft.description, draft.photos?.length ?? 0, draft.files?.length ?? 0, departments.map((d) => d.name)),
      keyboard: [
        [{ text: '📨 Отправить', payload: cb.userSend }],
        [
          { text: '✏️ Изменить', payload: cb.userEdit },
          { text: '✖️ Отмена', payload: cb.userCancel },
        ],
      ],
    });
  }

  async send(user: User, res: Responder): Promise<void> {
    const session = await this.sessions.get(user);
    const { categoryId, branchId, departmentIds, room, description, photos, files } = session.draft;
    if (session.state !== SessionState.CONFIRM || !categoryId || !branchId || !departmentIds?.length || !room || !description) {
      return res.notify(MSG.invalidAction);
    }
    // Атомарный захват черновика: повторное или параллельное нажатие «Отправить» не создаст вторую заявку.
    if (!(await this.sessions.claimConfirm(user))) return res.notify(MSG.invalidAction);
    const ticket = await this.tickets.create(user, { categoryId, branchId, departmentIds, room, description, photos, files });
    await res.show({ text: MSG.created(ticket.number), keyboard: [[{ text: '⬅️ В меню', payload: cb.menu }]] });
  }

  async edit(user: User, res: Responder): Promise<void> {
    const session = await this.sessions.get(user);
    if (session.state !== SessionState.CONFIRM) return res.notify(MSG.invalidAction);
    await this.startCreate(user, res);
  }

  async cancel(user: User, res: Responder): Promise<void> {
    await this.sessions.reset(user);
    await res.show({ text: MSG.cancelled, keyboard: mainMenuKeyboard(user) });
  }

  async list(user: User, kind: UserListKind, pageNo: number, res: Responder): Promise<void> {
    const page = await this.tickets.listForUser(user, kind, pageNo);
    if (page.total === 0) {
      return res.show({ text: MSG.noTickets, keyboard: [[{ text: '⬅️ В меню', payload: cb.menu }]] });
    }
    await res.show({
      text: kind === 'active' ? MSG.listActive(page.total) : MSG.listClosed(page.total),
      keyboard: ticketListKeyboard(page, (p) => cb.userList(kind, p)),
    });
  }

  async openOwnTicket(user: User, number: number, res: Responder): Promise<void> {
    const ticket = await this.tickets.getForViewer(user, number);
    const comments = await this.tickets.userVisibleComments(ticket.id);
    const tail = comments.slice(-5).map((c) => `💬 ${c.author.displayName}: ${c.text}`);
    await res.show({
      text: [userTicketCard(ticket), ...(tail.length ? ['', ...tail] : [])].join('\n'),
      keyboard: userTicketKeyboardFor(ticket),
    });
  }

  async showPhotos(user: User, number: number, res: Responder): Promise<void> {
    const attachments = await this.tickets.attachmentsFor(user, number);
    if (attachments.images.length === 0 && attachments.files.length === 0) return res.notify(MSG.noAttachments);
    await res.show({
      text: `Вложения к заявке #${number}`,
      images: attachments.images,
      files: attachments.files,
      keyboard: [[{ text: '⬅️ К заявке', payload: cb.ticket(number) }]],
    });
  }

  async rate(user: User, number: number, rating: number, res: Responder): Promise<void> {
    await this.tickets.rateQuality(user, number, rating);
    await res.show({ text: `Спасибо! Оценка заявки #${number}: ${rating}/5`, keyboard: [[{ text: '⬅️ К заявке', payload: cb.ticket(number) }]] });
  }

  async startReply(user: User, number: number, res: Responder): Promise<void> {
    const ticket = await this.tickets.getForViewer(user, number);
    if (ticket.userId !== user.id) return res.notify(MSG.invalidAction);
    await this.sessions.set(user, SessionState.ENTER_COMMENT, { ticketNumber: number });
    await res.show({ text: MSG.askReply, keyboard: [[{ text: '✖️ Отмена', payload: cb.ticket(number) }]] });
  }

  async onReplyText(user: User, number: number, text: string, res: Responder): Promise<void> {
    await this.tickets.userReply(user, number, text);
    await this.sessions.reset(user);
    await res.show({ text: MSG.replySaved, keyboard: [[{ text: '⬅️ К заявке', payload: cb.ticket(number) }]] });
  }
}

export const PAGE_SIZE = LIMITS.PAGE_SIZE;
