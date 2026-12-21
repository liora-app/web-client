import { expect, test } from '@playwright/test'
import { Mesh, Object3D } from 'three'
import { articulation } from '../../src/chat/ui/liora-articulation'

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== 'desktop', 'Rig maths run in Node')
})

function rig() {
  const head = new Object3D(), jaw = new Object3D()
  const speech = articulation(head)
  const mouth = head.children[0] as Mesh
  function frames(level: number, count = 6) {
    for (let i = 0; i < count; i++) {
      head.quaternion.identity()
      jaw.quaternion.identity()
      speech.reset()
      speech.energy(level)
      speech.update(1 / 60, jaw)
    }
    return jaw.rotation.x
  }
  return { speech, frames, mouth }
}

test('jaw follows amplitude and closes during silence or cancellation', () => {
  const { speech, frames, mouth } = rig()
  speech.startSpeech('Привіт. Як ти?', 1.8)
  expect(frames(0)).toBeCloseTo(0)
  const soft = frames(.15)
  expect(soft).toBeGreaterThan(0)
  expect(frames(1)).toBeGreaterThan(soft)
  expect(mouth.visible).toBe(true)
  frames(0, 8)
  expect(mouth.visible).toBe(false)
  frames(.9)
  speech.stopSpeech()
  frames(1, 8)
  expect(mouth.visible).toBe(false)
  expect(frames(Number.NaN)).toBeCloseTo(0)
})

test('a new phrase changes vowel shape without interrupting playback', () => {
  const { speech, frames, mouth } = rig()
  speech.startSpeech('Ого!', .65)
  frames(.65)
  expect(mouth.morphTargetInfluences![1]).toBeGreaterThan(.4)
  speech.startSpeech('Так.', .4)
  frames(.65)
  expect(mouth.visible).toBe(true)
  expect(mouth.morphTargetInfluences![1]).toBeLessThan(.15)
  speech.reset()
  expect(mouth.visible).toBe(false)
})

test('audio time drives the vowel estimate after a dropped frame', () => {
  const { speech, mouth } = rig()
  speech.startSpeech('Так. О!', 1)
  speech.energy(.8, .8)
  speech.update(.05, new Object3D())
  expect(mouth.morphTargetInfluences![1]).toBeGreaterThan(.35)
})
