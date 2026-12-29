import { action, append, byId } from "./workspace";

// In-app confirm and prompt. Resolves to null when dismissed in any way, so a
// caller can only continue after an explicit yes.
interface Question {
  title: string;
  body?: string;
  yes: string;
  no?: string;
  danger?: boolean;
  field?: { label: string; value: string; placeholder?: string; choices?: string[] };
}

const dialog = byId<HTMLDialogElement>("ask");
const input = byId<HTMLInputElement>("ask-input");
const confirm = byId<HTMLButtonElement>("ask-confirm");
byId<HTMLButtonElement>("ask-cancel").onclick = () => dialog.close("");

export function ask({ title, body = "", yes, no = "Never mind", danger = false, field }: Question): Promise<string | null> {
  if (dialog.open) return Promise.resolve(null);
  byId("ask-title").textContent = title;
  byId("ask-body").textContent = body;
  byId("ask-body").hidden = !body;
  byId("ask-cancel").textContent = no;
  confirm.textContent = yes;
  confirm.className = danger ? "btn btn-danger" : "btn btn-ink";
  byId("ask-field").hidden = !field;
  const choices = byId("ask-choices");
  choices.replaceChildren();
  if (field) {
    byId("ask-label").textContent = field.label;
    input.value = field.value;
    input.placeholder = field.placeholder ?? "";
    for (const choice of field.choices ?? []) append(choices, action(choice, () => { input.value = choice; input.focus(); }));
  }
  dialog.returnValue = "";
  dialog.showModal();
  if (field) input.select();
  else confirm.focus();
  return new Promise(resolve => dialog.addEventListener("close", () => {
    resolve(dialog.returnValue === "yes" ? (field ? input.value.trim() : "yes") : null);
  }, { once: true }));
}
