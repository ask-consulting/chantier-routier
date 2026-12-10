import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import MockAdapter from "axios-mock-adapter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ControlResult, type IMyWorksite, type IWorksiteTask, Permission, PlanNodeLevel } from "@chantia/shared";
import { apiClient } from "@/shared/api/http-client";
import { renderWithProviders } from "@/test/render";
import { WorksiteHome } from "./worksite-home";
import { WorksiteMembers } from "./worksite-members";

let granted = new Set<Permission>();
/** Set: the rights granted are held on that worksite only — an unscoped check still sees them, a scoped one on another worksite does not. */
let onlyOn: string | null = null;
/** Who is signed in: by default somebody not on the team edited. */
let meId = "me-not-on-the-team";
vi.mock("@/features/auth", () => ({
  usePermission: (permission: Permission, worksiteId?: string) =>
    granted.has(permission) && (onlyOn === null || worksiteId === undefined || worksiteId === onlyOn),
  // Signed in as somebody who is not on the team edited.
  useSession: () => ({ user: { id: meId } }),
}));
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: React.ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const ID = "11111111-1111-4111-8111-111111111111";
const site = (over: Partial<IMyWorksite> = {}): IMyWorksite => ({
  id: ID,
  code: "RN1-01",
  name: "Réfection de la RN1",
  client: "Direction régionale",
  plannedStartDate: "2026-01-01",
  plannedEndDate: "2026-01-31",
  health: "late",
  progress: 42,
  plannedProgress: 60,
  delayDays: 9,
  phases: [
    {
      label: "Préparation",
      plannedStart: "2026-01-01",
      plannedEnd: "2026-01-05",
      progress: 100,
    },
    {
      label: "Chaussée",
      plannedStart: "2026-01-06",
      plannedEnd: "2026-01-31",
      progress: 20,
    },
  ],
  nextSteps: [
    { label: "Essai de densité", plannedStart: "2026-01-20", isControl: true },
  ],
  memberCount: 2,
  ...over,
});
const line = (
  id: string,
  label: string,
  progress: number,
  children: IWorksiteTask[] = [],
): IWorksiteTask => ({
  id,
  level: children.length ? PlanNodeLevel.TASK : PlanNodeLevel.SUBTASK,
  label,
  isControl: false,
  plannedStart: "2026-01-06",
  plannedEnd: "2026-01-10",
  progress,
  children,
});
const plan = {
  tasks: [
    line("p1", "Préparation", 100, [
      line("t1", "Installation", 100, [line("s1", "Base vie", 100)]),
    ]),
    line("p2", "Chaussée", 20, [
      line("t2", "Couche de base", 20, [
        line("s2", "Mise en œuvre", 40),
        line("s3", "Essai", 0),
      ]),
    ]),
  ],
};

let mock: MockAdapter;
beforeEach(() => {
  onlyOn = null;
  granted = new Set([
    Permission.PROGRESS_RECORD,
    Permission.WORKSITE_MANAGE,
    Permission.EQUIPMENT_READ,
  ]);
  mock = new MockAdapter(apiClient);
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});
afterEach(() => {
  mock.restore();
  cleanup();
});

describe("WorksiteHome", () => {
  beforeEach(() => {
    mock.onGet(`/worksites/${ID}/plan`).reply(200, plan);
  });

  it("shows where the worksite stands and what comes next", async () => {
    renderWithProviders(<WorksiteHome worksite={site()} />);

    expect(
      screen.getByRole("heading", { name: "Réfection de la RN1" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Planning détaillé" }).getAttribute("href"),
    ).toBe("/planning");
    expect(screen.getByText("9 j")).toBeTruthy();
    expect(screen.getByText("Prévu à cette date : 60 %")).toBeTruthy();
    // In the « prochaine étape » figure, and at the top of what comes next.
    expect(screen.getAllByText("Essai de densité")).toHaveLength(2);
    expect(screen.getAllByText("Contrôle").length).toBeGreaterThan(0);
  });

  it("saves the progress of a subtask when it is released", async () => {
    mock.onPatch("/worksite-tasks/s2/progress").reply(204);
    renderWithProviders(<WorksiteHome worksite={site()} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Avancement" }));

    const slider = await screen.findByLabelText("Mise en œuvre");
    fireEvent.change(slider, { target: { value: "80" } });
    fireEvent.keyUp(slider);
    // Released, then left: the same value, from the same read, goes once.
    fireEvent.pointerUp(slider);
    fireEvent.blur(slider);

    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    // With the progress read: changed since by someone else, the API refuses it.
    expect(JSON.parse(mock.history.patch[0]?.data as string)).toEqual({
      progress: 80,
      previousProgress: 40,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mock.history.patch).toHaveLength(1);
  });

  it("says a line at 100 is done (410 manualRemoved) — lowering it is reopening — and shows its box once read again", async () => {
    let reads = 0;
    const at100 = structuredClone(plan);
    at100.tasks[1]!.children[0]!.children[0]!.progress = 100;
    mock.onGet(`/worksites/${ID}/plan`).reply(() => {
      reads += 1;
      if (reads === 1) return [200, at100];
      // Taken over by the API: done, by no one, its box served.
      const done = structuredClone(at100);
      Object.assign(done.tasks[1]!.children[0]!.children[0]!, { progressBy: "done", doneAt: "2026-12-08T10:00:00.000Z", doneByLabel: null, completionId: "ev-1" });
      return [200, done];
    });
    mock.onPatch("/worksite-tasks/s2/progress").reply(410, { statusCode: 410, message: "x", errors: [{ field: "progress", code: "progress.errors.manualRemoved", message: "x" }] });
    renderWithProviders(<WorksiteHome worksite={site()} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Avancement" }));

    const slider = (await screen.findByLabelText("Mise en œuvre")) as HTMLInputElement;
    fireEvent.change(slider, { target: { value: "60" } });
    fireEvent.keyUp(slider);

    expect(await screen.findByText(/marquée faite : son avancement ne se baisse plus au curseur/)).toBeTruthy();
    await waitFor(() => expect(reads).toBeGreaterThan(1));
    // Read again: the line is the box's now, no slider left on it.
    await waitFor(() => expect(screen.queryByRole("slider", { name: "Mise en œuvre" })).toBeNull());
  });

  it("says a progress changed meanwhile (409 progressChanged), and shows the one read again", async () => {
    let reads = 0;
    mock.onGet(`/worksites/${ID}/plan`).reply(() => {
      reads += 1;
      if (reads === 1) return [200, plan];
      // Changed by someone else: the line must show theirs, not the one first read.
      const changed = structuredClone(plan);
      changed.tasks[1]!.children[0]!.children[0]!.progress = 70;
      return [200, changed];
    });
    mock.onPatch("/worksite-tasks/s2/progress").reply(409, { statusCode: 409, message: "x", errors: [{ field: "previousProgress", code: "planning.errors.progressChanged", message: "x" }] });
    renderWithProviders(<WorksiteHome worksite={site()} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Avancement" }));

    const slider = (await screen.findByLabelText("Mise en œuvre")) as HTMLInputElement;
    fireEvent.change(slider, { target: { value: "80" } });
    fireEvent.keyUp(slider);

    expect(await screen.findByText(/a changé cet avancement entre-temps : rien n’a été écrit/)).toBeTruthy();
    await waitFor(() => expect(reads).toBeGreaterThan(1));
    // Nothing of the refused draft kept: the line shows what is there now.
    await waitFor(() => expect(slider.value).toBe("70"));
  });

  it("holds the slider while a progress goes, so it is never sent against its own", async () => {
    let release: () => void = () => undefined;
    mock.onPatch("/worksite-tasks/s2/progress").reply(
      () => new Promise((resolve) => { release = () => resolve([204]); }),
    );
    renderWithProviders(<WorksiteHome worksite={site()} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Avancement" }));

    const slider = (await screen.findByLabelText("Mise en œuvre")) as HTMLInputElement;
    fireEvent.change(slider, { target: { value: "80" } });
    fireEvent.keyUp(slider);

    await waitFor(() => expect(slider.disabled).toBe(true));
    release();
    await waitFor(() => expect(slider.disabled).toBe(false));
  });

  it("leaves a control to its check — no progress by hand — and says its last check", async () => {
    const withControl = structuredClone(plan);
    const essai = withControl.tasks[1]!.children[0]!.children[1]!;
    essai.isControl = true;
    essai.lastCheck = {
      result: ControlResult.REFUSED,
      checkedAt: "2026-01-15T09:00:00.000Z",
      checkedByLabel: "Sami T.",
      comment: "Compacité insuffisante",
      photoCount: 2,
      clockAdjusted: false,
    };
    mock.onGet(`/worksites/${ID}/plan`).reply(200, withControl);
    renderWithProviders(<WorksiteHome worksite={site()} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Avancement" }));

    expect((await screen.findByLabelText(/^Essai/)).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/un contrôle accepté met la ligne à 100 %/)).toBeTruthy();
    expect(screen.getByText("Contrôle refusé")).toBeTruthy();
    // On the site's clock, with the time: 09:00 UTC is 10:00 in Tunis.
    const when = screen.getByText(/10:00$/);
    expect(when.className).toContain("whitespace-nowrap");
    expect(when.parentElement!.textContent).toMatch(/par Sami T\., le /);
    expect(screen.getByText(/Compacité insuffisante/)).toBeTruthy();
    // The line beside it, not a control, is entered as before.
    expect((screen.getByLabelText("Mise en œuvre") as HTMLInputElement).disabled).toBe(false);
    // Checked from here, with its history; the line beside it has neither.
    expect(screen.getByRole("button", { name: "Enregistrer un contrôle de « Essai »" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Historique des contrôles de « Essai »" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Historique des contrôles/ })).toHaveLength(1);
    // Its progress bar first, the panel under it.
    const bar = screen.getByLabelText(/^Essai/);
    const record = screen.getByRole("button", { name: "Enregistrer un contrôle de « Essai »" });
    expect(bar.compareDocumentPosition(record) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says why the API refused a progress by hand on a control", async () => {
    mock.onPatch("/worksite-tasks/s2/progress").reply(400, { statusCode: 400, message: "x", errors: [{ field: "progress", code: "planning.errors.controlByCheck", message: "x" }] });
    renderWithProviders(<WorksiteHome worksite={site()} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Avancement" }));

    const slider = await screen.findByLabelText("Mise en œuvre");
    fireEvent.change(slider, { target: { value: "80" } });
    fireEvent.keyUp(slider);
    expect(await screen.findByText(/un contrôle accepté met la ligne à 100 %/)).toBeTruthy();
  });

  it("says why progress cannot be saved on someone else’s worksite", async () => {
    mock.onPatch("/worksite-tasks/s2/progress").reply(404);
    renderWithProviders(<WorksiteHome worksite={site()} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Avancement" }));

    const slider = await screen.findByLabelText("Mise en œuvre");
    fireEvent.change(slider, { target: { value: "80" } });
    fireEvent.blur(slider);

    expect(await screen.findByText(/que sur vos chantiers/)).toBeTruthy();
  });

  it("lets whoever cannot enter progress only read it", async () => {
    granted = new Set();
    renderWithProviders(<WorksiteHome worksite={site()} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Avancement" }));

    expect(
      (await screen.findByLabelText("Mise en œuvre")).hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen.queryByRole("button", { name: "Saisir l'avancement" }),
    ).toBeNull();
  });

  it("lets a right to record progress on another worksite only read it here", async () => {
    granted = new Set([Permission.PROGRESS_RECORD]);
    onlyOn = "another-worksite";
    renderWithProviders(<WorksiteHome worksite={site()} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Avancement" }));

    expect(
      (await screen.findByLabelText("Mise en œuvre")).hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen.queryByRole("button", { name: "Saisir l'avancement" }),
    ).toBeNull();
  });

  it("opens on who works where for /#tasks — where the team screen sends who staffs it", async () => {
    mock.onGet(`/worksites/${ID}/task-team`).reply(200, { workers: [], equipment: [], crew: [] });
    window.location.hash = "#tasks";
    try {
      renderWithProviders(<WorksiteHome worksite={site()} />);
      expect(await screen.findByRole("button", { name: "Rattacher un ouvrier" })).toBeTruthy();
    } finally {
      window.location.hash = "";
    }
  });

  it("goes to who works where when /#tasks is followed while already on the page", async () => {
    mock.onGet(`/worksites/${ID}/task-team`).reply(200, { workers: [], equipment: [], crew: [] });
    try {
      renderWithProviders(<WorksiteHome worksite={site()} />);
      expect(screen.queryByRole("button", { name: "Rattacher un ouvrier" })).toBeNull();
      // Only the hash changes: the same page, no new mount.
      act(() => {
        window.location.hash = "#tasks";
        window.dispatchEvent(new HashChangeEvent("hashchange"));
      });
      expect(await screen.findByRole("button", { name: "Rattacher un ouvrier" })).toBeTruthy();

      // Another tab by hand, then the same link again: it opens the tab once more.
      fireEvent.click(screen.getByRole("tab", { name: "Avancement" }));
      expect(window.location.hash).toBe("");
      expect(screen.queryByRole("button", { name: "Rattacher un ouvrier" })).toBeNull();
      act(() => {
        window.location.hash = "#tasks";
        window.dispatchEvent(new HashChangeEvent("hashchange"));
      });
      expect(await screen.findByRole("button", { name: "Rattacher un ouvrier" })).toBeTruthy();
    } finally {
      window.location.hash = "";
    }
  });

  it("points to the planning when there is none", async () => {
    mock.onGet(`/worksites/${ID}/plan`).reply(200, { tasks: [] });
    renderWithProviders(<WorksiteHome worksite={site()} />);
    fireEvent.click(await screen.findByRole("tab", { name: "Avancement" }));

    expect(
      await screen.findByText("Ce chantier n'a pas encore de planning"),
    ).toBeTruthy();
  });

});

describe("WorksiteMembers", () => {
  it("changes the team, each with a profile — leaving those on every worksite alone", async () => {
    const profile = (id: string, name: string, baseKey: string | null, isAdmin = false) => ({
      id,
      name,
      description: null,
      permissions: [],
      isAdmin,
      baseKey,
    });
    mock.onGet(`/worksites/${ID}/members`).reply(200, [
      {
        userId: "u1",
        firstName: "Mohamed",
        lastName: "Ayari",
        profileId: "chef",
        profileName: "Chef de chantier",
        allWorksites: false,
      },
      {
        userId: "u3",
        firstName: "Leila",
        lastName: "Trabelsi",
        profileId: "admin",
        profileName: "Administrateur",
        allWorksites: true,
      },
    ]);
    mock.onGet("/access-profiles").reply(200, [
      profile("admin", "Administrateur", "admin", true),
      profile("chef", "Chef de chantier", "foreman"),
      profile("lead", "Chef de projet", "site_manager"),
      profile("sec", "Secrétaire", null),
    ]);
    mock.onGet(/\/users/).reply(200, {
      items: [
        { id: "u1", firstName: "Mohamed", lastName: "Ayari", role: "foreman" },
        { id: "u2", firstName: "Slim", lastName: "Gharbi", role: "site_manager" },
        { id: "u3", firstName: "Leila", lastName: "Trabelsi", role: "admin" },
      ],
      total: 3,
      page: 1,
      limit: 3,
    });
    mock.onPut(`/worksites/${ID}/members`).reply(204);
    renderWithProviders(<WorksiteMembers worksiteId={ID} />);
    expect(await screen.findByText("Mohamed Ayari")).toBeTruthy();
    expect(screen.getByText("Tous les chantiers")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Modifier l'équipe" }));
    // On every worksite: shown, ticked, not editable here.
    const leila = (await screen.findByLabelText("Leila Trabelsi")) as HTMLInputElement;
    expect(leila.disabled).toBe(true);
    // A newcomer starts with the profile made from their role, and it can change.
    fireEvent.click(screen.getByLabelText("Slim Gharbi"));
    expect((screen.getByLabelText("Profil de Slim Gharbi") as HTMLSelectElement).value).toBe("lead");
    fireEvent.change(screen.getByLabelText("Profil de Slim Gharbi"), { target: { value: "sec" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

    await waitFor(() => expect(mock.history.put).toHaveLength(1));
    expect(JSON.parse(mock.history.put[0]?.data as string)).toEqual({
      members: [
        { userId: "u1", profileId: "chef" },
        { userId: "u2", profileId: "sec" },
      ],
    });
  });

  it("never lets the caller change their own line, and says why a change is refused", async () => {
    const profile = (id: string, name: string, baseKey: string | null, isAdmin = false) => ({
      id,
      name,
      description: null,
      permissions: [],
      isAdmin,
      baseKey,
    });
    mock.onGet(`/worksites/${ID}/members`).reply(200, [
      {
        userId: "u1",
        firstName: "Mohamed",
        lastName: "Ayari",
        profileId: "chef",
        profileName: "Chef de chantier",
        allWorksites: false,
      },
      {
        userId: "u3",
        firstName: "Leila",
        lastName: "Trabelsi",
        profileId: "admin",
        profileName: "Administrateur",
        allWorksites: true,
      },
    ]);
    mock.onGet("/access-profiles").reply(200, [
      profile("admin", "Administrateur", "admin", true),
      profile("chef", "Chef de chantier", "foreman"),
      profile("lead", "Chef de projet", "site_manager"),
      profile("sec", "Secrétaire", null),
    ]);
    mock.onGet(/\/users/).reply(200, {
      items: [
        { id: "u1", firstName: "Mohamed", lastName: "Ayari", role: "foreman" },
        { id: "u2", firstName: "Slim", lastName: "Gharbi", role: "site_manager" },
        { id: "u3", firstName: "Leila", lastName: "Trabelsi", role: "admin" },
      ],
      total: 3,
      page: 1,
      limit: 3,
    });
    mock.onPut(`/worksites/${ID}/members`).reply(204);
    meId = "u1";
    mock.onPut(`/worksites/${ID}/members`).reply(403, { message: "forbidden" });
    renderWithProviders(<WorksiteMembers worksiteId={ID} />);
    fireEvent.click(await screen.findByRole("button", { name: "Modifier l'équipe" }));

    // One's own line is shown, and not editable.
    expect(((await screen.findByLabelText("Mohamed Ayari")) as HTMLInputElement).disabled).toBe(true);
    // The administrator's profile is never offered on one worksite.
    fireEvent.click(screen.getByLabelText("Slim Gharbi"));
    const offered = Array.from((screen.getByLabelText("Profil de Slim Gharbi") as HTMLSelectElement).options).map(
      (option) => option.value,
    );
    expect(offered).not.toContain("admin");

    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByText(/Vous ne pouvez pas faire ce changement/)).toBeTruthy();
    meId = "me-not-on-the-team";
  });

  it("takes somebody off the team", async () => {
    mock.onGet(`/worksites/${ID}/members`).reply(200, [
      {
        userId: "u1",
        firstName: "Mohamed",
        lastName: "Ayari",
        profileId: "chef",
        profileName: "Chef de chantier",
        allWorksites: false,
      },
    ]);
    mock.onGet("/access-profiles").reply(200, [
      { id: "chef", name: "Chef de chantier", description: null, permissions: [], isAdmin: false, baseKey: "foreman" },
    ]);
    mock.onGet(/\/users/).reply(200, {
      items: [{ id: "u1", firstName: "Mohamed", lastName: "Ayari", role: "foreman" }],
      total: 1,
      page: 1,
      limit: 1,
    });
    mock.onPut(`/worksites/${ID}/members`).reply(204);
    renderWithProviders(<WorksiteMembers worksiteId={ID} />);

    fireEvent.click(await screen.findByRole("button", { name: "Modifier l'équipe" }));
    fireEvent.click(await screen.findByLabelText("Mohamed Ayari"));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

    await waitFor(() => expect(mock.history.put).toHaveLength(1));
    expect(JSON.parse(mock.history.put[0]?.data as string)).toEqual({ members: [] });
  });

  it("leaves the team as it is for one who manages another worksite only", async () => {
    onlyOn = "another-worksite";
    mock.onGet(`/worksites/${ID}/members`).reply(200, []);
    renderWithProviders(<WorksiteMembers worksiteId={ID} />);

    expect(await screen.findByText("Personne n'est encore affecté à ce chantier.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Modifier l'équipe" })).toBeNull();
  });

  it("leaves the team as it is for whoever may not manage it", async () => {
    granted = new Set();
    mock.onGet(`/worksites/${ID}/members`).reply(200, []);
    renderWithProviders(<WorksiteMembers worksiteId={ID} />);

    expect(await screen.findByText("Personne n'est encore affecté à ce chantier.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Modifier l'équipe" })).toBeNull();
  });
});
