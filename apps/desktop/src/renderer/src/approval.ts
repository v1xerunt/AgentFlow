import type { ApprovalRequest } from '@agentflow/core'
import { t } from '@agentflow/core/localization'

// Parallel branches must never stack two decision dialogs on top of each other.
let queue = Promise.resolve()
export function requestApproval(request: ApprovalRequest) {
  const answer = queue.then(() => ask(request))
  queue = answer.then(() => {}, () => {})
  return answer
}

function ask({ name, inputs, signal }: ApprovalRequest): Promise<boolean> {
  signal.throwIfAborted()
  return new Promise(resolve => {
    const dialog = document.createElement('dialog')
    dialog.className = 'approval-dialog'
    const title = document.createElement('h2')
    title.textContent = t("Allow {0} to run?", [name])
    dialog.setAttribute('aria-label', title.textContent)
    dialog.append(title)
    for (const input of inputs) {
      const details = document.createElement('details')
      const summary = document.createElement('summary')
      summary.textContent = input.name
      const text = document.createElement('pre')
      text.textContent = input.text
      details.append(summary, text)
      dialog.append(details)
    }
    const actions = document.createElement('footer')
    const stop = () => dialog.close()
    const reject = document.createElement('button')
    reject.textContent = t("Reject")
    reject.autofocus = true
    reject.onclick = stop
    const approve = document.createElement('button')
    approve.textContent = t("Approve once")
    approve.onclick = () => dialog.close('approve')
    actions.append(reject, approve)
    dialog.append(actions)
    dialog.onclose = () => {
      signal.removeEventListener('abort', stop)
      dialog.remove()
      resolve(!signal.aborted && dialog.returnValue === 'approve')
    }
    document.body.append(dialog)
    dialog.showModal()
    signal.addEventListener('abort', stop, { once: true })
  })
}
