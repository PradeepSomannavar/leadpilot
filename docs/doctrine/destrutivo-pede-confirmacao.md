# Doctrine of Destructive Action

> Law about the **click that deletes**: every action that destroys work on the screen requires confirmation, and the
> confirmation says **what goes away**. Complements `docs/doctrine/versionamento.md` (the number that
> the change produces) dealing with what the change **does to the work of whoever is on the screen**.

## The root principle

The question is not *"is this action dangerous?"* — whoever wrote the code answers "no" to themselves
button. The question is:

> **"If this click is wrong, what does the operator lose?"**

If the answer includes work that he doesn't redo from memory — a canvas assembled by hand during
half an hour, a stream with published versions — the click cannot be the first. It's not about
User fear: is that the cost of error is asymmetric. Confirming costs one second; lose the
canvas costs the turn.

## The case that originated the rule (issue #700)

In the follow-up builder, the button to delete the **selection** (node or edge) and the button to delete the
**entire stream** share the same bar seat: same trash can icon, same destructive color,
same size, just a few pixels apart — in
`app/app/ai/followups/[id]/_components/PublishBar.tsx`.

Only one of the two asked for confirmation. The resulting arrangement is the worst possible between two brothers: the
button closest to hand (the one there to clear what the operator just selected) triggered the
deletion on the first click, while the neighbor — the identical icon that deletes the stream and, with it,
versions and inscriptions — I asked before. Who learned to trust the trash can in that corner
I trusted with half the protection, and the error cost the canvas its work.

**The asymmetry was the defect.** Not the button: the action is legitimate and needs to exist. Two buttons
twins in the same place cannot have different contracts.

## The ruler

| The click… | Confirmation |
|---|---|
| Does not delete work (save, publish, organize, toggle selection) | **None** — pure friction protects no one |
| Delete work (node, edge, flow, template, source, credential) | **Mandatory**, with **named target** in the title |
| Delete in batch or remove the screen from place (e.g. delete the open flow) | Mandatory, saying **what goes together** and that **there is no undoing** |

The named target is half the rule. "He is sure?" doesn't say anything: who clicked by mistake
confirm again for the same reason you made a mistake. *"Delete this node?"* is a question that only asks
sense if that was what he wanted — and the error dies there.

## How to apply

The house pattern is the `AlertDialog` of `components/ui/alert-dialog`, the same as
`DeleteFollowupFlowButton`:

1. The destructive button **only opens the dialog** (`setOpen(true)`) — never calls for deletion.
2. The title names the target in the on-screen vocabulary: *"Delete this node?"*, *"Delete this edge?"*.
3. The description says the **consequence** in one sentence: what is erased together and there is no undoing.
4. Actions: `Cancelar` and the one that excludes — **the deletion happens when clicking inside the dialog**.
5. When the target varies (node × edge), the text follows the selection; variety without own text
It's not confirmation, it's noise.

## Verification

The call-site contract is measured in testing, not in prose:
`app/app/ai/followups/[id]/_components/PublishBar.test.tsx` fixes that nothing is deleted before
confirmation, that cancel does not delete, that confirm deletes once, and that the dialog names the
target according to selection. On the canvas side,
`tests/unit/followup-excluir-no-leva-as-arestas.test.ts` guarantees that deleting the node continues to take
the edges connected — the phrase that confirmation promises.

There is no scanning gate: the rule applies to the review of whoever adds the next button
destructive and in call-site tests. An alert that only exists for already corrected screens does not
ages better than others.
