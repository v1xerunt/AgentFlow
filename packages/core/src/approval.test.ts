import { describe, expect, it, vi } from 'vitest'
import { graphDefinitionSchema } from '@agentflow/schema'
import { executeGraph } from './index'
import { validateHostGraph } from './host-run'

const prompts = { system: { content: 'Test' }, input: { content: '' }, output: { content: 'Verdict' } }
const agent = { type: 'agent', name: 'Reviewer', provider: 'host', model: 'inherit', prompts }
function flow(human = false) {
  return graphDefinitionSchema.parse({
    version: 1, name: 'Test', goal: '',
    nodes: { review: agent, write: { ...agent, name: 'Write', approval: { human, reviewers: ['review'] } } },
    links: [{ id: 'check', type: 'pass', sourceId: 'review', targetId: 'write' }]
  })
}

const invoke = (content: string) => vi.fn(async () => ({ providerId: 'test', model: 'test', content }))

describe('approval gates', () => {
  it.each(['BLOCK','PASS later','Verdict: PASS','\nPASS','pass'])('blocks %j before asking or invoking', async content => {
    const modelInvoker = invoke(content)
    const requestApproval = vi.fn(async () => true)
    await expect(executeGraph(flow(true), { delayMs: 0, modelInvoker, requestApproval })).rejects.toThrow()
    expect(requestApproval).not.toHaveBeenCalled()
    expect(modelInvoker).toHaveBeenCalledTimes(1)
  })

  it('requires an explicit decision on every invocation, including a partial rerun', async () => {
    const graph = flow(true)
    const modelInvoker = invoke('PASS\r\nChecked')
    const requestApproval = vi.fn(async () => true)
    const run = await executeGraph(graph, { delayMs: 0, modelInvoker, requestApproval })
    expect(run.status).toBe('completed')
    expect(requestApproval).toHaveBeenCalledOnce()
    const options = { delayMs: 0, modelInvoker, resumeArtifacts: run.artifacts, nodeIds: ['write'] }
    await expect(executeGraph(graph, options)).rejects.toThrow()
    await expect(executeGraph(graph, { ...options, requestApproval: async () => false })).rejects.toThrow()
    expect(modelInvoker).toHaveBeenCalledTimes(2)
  })

  it('fails closed on a disconnected reviewer or an unsupported host', async () => {
    const graph = flow()
    expect(() => validateHostGraph(graph)).toThrow(/approval/)
    graph.links = []
    await expect(executeGraph(graph, { delayMs: 0, modelInvoker: invoke('PASS') })).rejects.toThrow()
  })

  it('requires every selected reviewer to pass', async () => {
    const graph = flow()
    graph.nodes.second = { ...graph.nodes.review! }
    graph.links.push({ type: 'pass', id: 'check2', sourceId: 'second', targetId: 'write' })
    const write = graph.nodes.write
    if (write?.type !== 'agent') throw Error()
    write.approval!.reviewers.push('second')
    const modelInvoker = invoke('BLOCK').mockResolvedValueOnce({ providerId: 'test', model: 'test', content: 'PASS' })
    await expect(executeGraph(graph, { modelInvoker, delayMs: 0 })).rejects.toThrow()
    expect(modelInvoker).toHaveBeenCalledTimes(2)
  })

  it('cannot start the agent after cancellation during approval', async () => {
    const controller = new AbortController()
    const modelInvoker = invoke('PASS')
    const run = await executeGraph(flow(true), {
      signal: controller.signal, delayMs: 0, modelInvoker,
      requestApproval: async () => {
        controller.abort()
        return true
      }
    })
    expect(run.status).toBe('cancelled')
    expect(modelInvoker).toHaveBeenCalledOnce()
  })

  it('reads one visible output file, never the filename', async () => {
    const graph = flow()
    graph.nodes.files = { type: 'output', name: 'Result', ownerAgentId: 'review', directory: 'out', extractText: true, note: '' }
    graph.links = [{ id: 'files', type: 'input', sourceId: 'files', targetId: 'write' }]
    const write = graph.nodes.write
    if (write?.type !== 'agent') throw Error()
    write.approval = { human: false, reviewers: ['files'] }
    const file = { name: 'PASS', relativePath: 'result.md', mode: 'text' as const, size: 4, mimeType: 'text/markdown', content: 'PASS' }
    for (const files of [[], [file, file], [{ ...file, content: 'BLOCK' }], [file]]) {
      const modelInvoker = vi.fn(async () => ({ providerId: 'test', model: 'test', content: 'result', files }))
      const result = executeGraph(graph, { delayMs: 0, modelInvoker })
      if (files.length === 1 && files[0] === file) expect((await result).status).toBe('completed')
      else await expect(result).rejects.toThrow()
    }
  })
})
