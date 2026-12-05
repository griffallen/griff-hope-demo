// Griff-only playtest adapter for production demo build 32b0eb2.
// It delegates actions to the existing table model and falls back to the
// regular table if a newer deployment replaces the model's component contract.
const root = document.getElementById('root')
const html = document.documentElement
const landscape = matchMedia('(orientation: landscape)')
const tools = document.createElement('button')
const popup = document.createElement('div')
const ghost = document.createElement('div')
const notice = document.createElement('div')
const bankSlot = document.createElement('div')
bankSlot.className = 'griff-bank-slot'
bankSlot.hidden = true
const mobileRound = document.createElement('div')
mobileRound.className = 'griff-mobile-round'

tools.className = 'griff-tools'
tools.textContent = 'Game tools ▾'
tools.type = 'button'
popup.className = 'griff-unit-popup'
popup.setAttribute('role', 'group')
popup.setAttribute('aria-label', 'Unit abilities')
ghost.className = 'griff-drag-label'
notice.className = 'griff-notice'
notice.setAttribute('role', 'status')
for (const element of [tools, popup, ghost, notice]) element.hidden = true
document.body.append(tools, popup, ghost, notice)

let drawerPinned = false
let drawerHovered = false
let closeDrawer
let toastTimer
let activeUnit
let drag
let droppedZone
let droppedCard
let pendingMove
let bankTarget
let openingBankSent = false
let nextSync = 0
let nextScroll = 0
let suppressClickUntil = 0

const match = () => root.querySelector('[data-table]')
const find = (selector) => match()?.querySelector(selector)
const zones = () => [...(match()?.querySelectorAll('[data-zone]') || [])]

function currentFiber(node) {
  if (!node) return null
  const key = Object.keys(node).find(name => name.startsWith('__reactFiber$'))
  const fiber = node[key]
  if (!fiber?.alternate) return fiber
  let top = fiber
  while (top.return) top = top.return
  return top.stateNode?.current === top ? fiber : fiber.alternate
}

function tableModel() {
  for (let fiber = currentFiber(find('[data-region="control-strip"]')); fiber; fiber = fiber.return) {
    const model = fiber.memoizedProps?.t
    if (typeof model?.beginPlay === 'function' && typeof model?.playActionsFor === 'function') return model
  }
  return null
}

function handCard(target, model) {
  const edge = target.closest('[data-hand-edge]')
  const tile = target.closest('[data-region="your-hand"] > *')
  if (edge) return model.view.hand.find(card => card.id === edge.dataset.handEdge)
  if (!tile) return null
  for (let fiber = currentFiber(tile); fiber; fiber = fiber.return) {
    const card = model.view.hand.find(card => card.id === fiber.key)
    if (card) return card
    if (fiber.stateNode === tile.parentElement) break
  }
  return null
}

function updateDrawer() {
  const open = drawerPinned || drawerHovered
  html.classList.toggle('griff-drawer-open', open)
  tools.setAttribute('aria-expanded', String(open))
}

function showDrawerOnHover(event) {
  if (event.pointerType !== 'mouse') return
  clearTimeout(closeDrawer)
  drawerHovered = true
  updateDrawer()
}

function leaveDrawer(event) {
  if (event.pointerType !== 'mouse') return
  clearTimeout(closeDrawer)
  closeDrawer = setTimeout(() => {
    drawerHovered = false
    updateDrawer()
  }, 220)
}

function drawerArea(target) {
  return target instanceof Element && (target === tools ||
    !!target.closest('[data-table] > :first-child, #root header:has(nav)'))
}

tools.addEventListener('click', () => {
  drawerPinned = !drawerPinned
  drawerHovered = false
  updateDrawer()
})
document.addEventListener('pointerover', event => {
  if (!tools.hidden && drawerArea(event.target)) showDrawerOnHover(event)
})
document.addEventListener('pointerout', event => {
  if (!tools.hidden && drawerArea(event.target) && !drawerArea(event.relatedTarget)) leaveDrawer(event)
})

function say(message) {
  clearTimeout(toastTimer)
  notice.textContent = message
  notice.hidden = false
  toastTimer = setTimeout(() => { notice.hidden = true }, 2300)
}

function placement(id, model) {
  if (!model?.myWindow || model.pending || model.view.phase !== 'loop') return null
  const legal = model.playActionsFor(id)
  const def = model.view.cardSet[model.view.cardOf[id]]
  if (!def || !legal.length) return null
  const home = model.zonesTopToBottom.at(-1)
  return {
    name: def.name,
    unit: def.type === 'unit',
    zones: new Set(def.type === 'unit' ? legal.map(play => play.zone ?? home) : model.zonesTopToBottom),
  }
}

function canStageBank(model) {
  return model.view.phase === 'setup' && model.setupPicks.length < model.setupN
}

function bankOption(id, model) {
  if (!model?.myWindow || model.pending || !model.view.hand.some(card => card.id === id)) return null
  if (canStageBank(model) && !model.setupPicks.includes(id)) return { staged: true }
  const action = model.resourceActionFor(id)
  return action ? { action } : null
}

function handDropOptions(id, model) {
  const play = placement(id, model)
  const bank = bankOption(id, model)
  if (!play && !bank) return null
  return {
    name: model.view.cardSet[model.view.cardOf[id]]?.name ?? 'Card',
    zones: new Set(),
    ...play,
    bank,
  }
}

function finishOpeningBank(model) {
  const ready = model?.view.phase === 'setup' && model.myWindow && !model.pending
    && model.setupN > 0 && model.setupPicks.length === model.setupN
  if (!ready) {
    openingBankSent = false
    return
  }
  const { rules, mulligans } = model.view
  const owed = rules.mulliganStyle === 'london' ? mulligans[model.seat] * rules.mulliganPenalty : 0
  if (!openingBankSent && model.setupBottoms.length === owed) {
    openingBankSent = true
    model.trySetupBank()
  }
}

function updateBankTarget(model) {
  let nextTarget
  if (model?.myWindow && !model.pending
      && (model.view.phase === 'setup' || model.view.actions.some(action => action.type === 'resource'))) {
    const desktop = !!find('[data-region="top-bar"]')
    nextTarget = find(desktop ? '[data-region="control-strip"]' : '[data-region="mobile-dock"]')
    if (!nextTarget) {
      const status = find('[data-region="your-panel"]')
      if (status) {
        if (bankSlot.parentElement !== status.parentElement) status.after(bankSlot)
        nextTarget = bankSlot
      }
    }
  }
  if (bankTarget !== nextTarget) {
    bankTarget?.removeAttribute('data-griff-bank-target')
    bankTarget?.classList.remove('griff-bank-ready', 'griff-bank-over')
    bankTarget = nextTarget
    bankTarget?.setAttribute('data-griff-bank-target', '')
  }
  bankSlot.hidden = nextTarget !== bankSlot
  if (model?.view.phase === 'setup' && bankTarget) {
    const clear = [...bankTarget.querySelectorAll('[data-selection="setup"] button')]
      .find(button => button.textContent.trim() === 'Clear')
    if (clear) {
      clear.setAttribute('data-griff-bank-cancel', '')
      clear.setAttribute('aria-label', 'Cancel banks')
    }
  }
}

function movementZones(model, id) {
  if (model?.view.phase !== 'loop' || !model.myWindow || model.pending) return []
  return model.view.actions
    .filter(action => action.type === 'move' && action.unit === id)
    .map(action => action.to)
}

function movement(id, model) {
  if (model?.selection && model.selection.kind !== 'unit') return null
  const legal = movementZones(model, id)
  return legal.length ? { name: model.unitName(id), zones: new Set(legal) } : null
}

function finishMove(model) {
  if (!pendingMove) return
  const { id, zone } = pendingMove
  if (!movementZones(model, id).includes(zone)) { pendingMove = undefined; return }
  const selection = model.selection
  if (selection?.kind !== 'unit' || selection.ids.length !== 1 || selection.ids[0] !== id) return
  pendingMove = undefined
  const target = { kind: 'zone', zone }
  if (model.isHighlighted(target)) model.clickTarget(target)
}

function resetDrag() {
  if (drag?.moving && html.hasPointerCapture(drag.pointerId)) html.releasePointerCapture(drag.pointerId)
  drag = undefined
  cancelAnimationFrame(nextScroll)
  nextScroll = 0
  ghost.hidden = true
  bankTarget?.classList.remove('griff-bank-ready', 'griff-bank-over')
  for (const zone of zones()) zone.classList.remove('griff-drop-zone', 'griff-over-zone')
}

function zoneAt(x, y) {
  return document.elementFromPoint(x, y)?.closest('[data-zone]') || null
}

function paintDrag() {
  if (!drag?.moving) return
  const { x, y, allowed } = drag
  const over = zoneAt(x, y)
  bankTarget?.classList.toggle('griff-bank-ready', !!allowed.bank)
  bankTarget?.classList.toggle('griff-bank-over',
    !!allowed.bank && bankTarget.contains(document.elementFromPoint(x, y)))
  for (const zone of zones()) {
    const legal = allowed.zones.has(Number(zone.dataset.zone))
    zone.classList.toggle('griff-drop-zone', legal)
    zone.classList.toggle('griff-over-zone', legal && zone === over)
  }
  ghost.style.left = Math.max(4, Math.min(x + 12, innerWidth - ghost.offsetWidth - 6)) + 'px'
  ghost.style.top = Math.max(26, Math.min(y + 14, innerHeight - ghost.offsetHeight - 6)) + 'px'
}

function scrollWhileDragging() {
  nextScroll = 0
  if (!drag?.moving) return
  const scroller = find('[data-region="center"]')
  if (!scroller) return
  const rect = scroller.getBoundingClientRect()
  if (drag.y < rect.top + 38) scroller.scrollTop -= 13
  if (drag.y > rect.bottom - 34) scroller.scrollTop += 11
  paintDrag()
  nextScroll = requestAnimationFrame(scrollWhileDragging)
}

document.addEventListener('pointerdown', event => {
  if (tools.hidden || event.button !== 0 || !(event.target instanceof Element)) return
  if (drawerPinned && !drawerArea(event.target)) { drawerPinned = false; updateDrawer() }
  const unit = event.target.closest('[data-griff-movable]')
  const hand = event.target.closest('[data-region="your-hand"], [data-hand-edge]')
  if ((!unit && !hand) || event.target.closest('button[aria-label^="Inspect"], button[aria-label^="Card details"]')) return
  const model = tableModel()
  const id = unit?.dataset.unit ?? (model && handCard(event.target, model)?.id)
  const kind = unit ? 'move' : 'play'
  const allowed = id && (unit ? movement(id, model) : handDropOptions(id, model))
  if (allowed) drag = {
    id, kind, pointerId: event.pointerId, x0: event.clientX, y0: event.clientY, allowed,
  }
}, true)

document.addEventListener('dragstart', event => {
  if (drag && event.target instanceof Element && event.target.closest('[data-region="your-hand"], [data-griff-movable]')) {
    event.preventDefault()
  }
}, true)

document.addEventListener('pointermove', event => {
  if (!drag || drag.pointerId !== event.pointerId) return
  drag.x = event.clientX
  drag.y = event.clientY
  if (!drag.moving) {
    if (Math.hypot(drag.x - drag.x0, drag.y - drag.y0) < 12) return
    drag.moving = true
    html.setPointerCapture(event.pointerId)
    ghost.textContent = drag.allowed.name
    ghost.hidden = false
    nextScroll = requestAnimationFrame(scrollWhileDragging)
  }
  if (event.cancelable) event.preventDefault()
  paintDrag()
}, { capture: true, passive: false })

document.addEventListener('pointerup', event => {
  if (!drag || drag.pointerId !== event.pointerId) return
  const { id, kind, moving } = drag
  const zone = zoneAt(event.clientX, event.clientY)
  const banking = bankTarget?.contains(document.elementFromPoint(event.clientX, event.clientY))
  resetDrag()
  if (!moving) return
  suppressClickUntil = performance.now() + 350
  const model = tableModel()
  if (kind === 'play' && banking) {
    const bank = bankOption(id, model)
    if (!bank) return
    activeUnit = droppedZone = droppedCard = undefined
    model.setConfirming(null)
    if (bank.staged) {
      model.setSetupPicks(picks => picks.includes(id) || picks.length >= model.setupN ? picks : [...picks, id])
      model.setHandExpanded(true)
    } else {
      model.apply(bank.action, model.seat)
    }
    queueSync()
    return
  }
  const allowed = kind === 'move' ? movement(id, model) : placement(id, model)
  const destination = Number(zone?.dataset.zone)
  if (!allowed || !allowed.zones.has(destination)) {
    if (zone) say(allowed ? 'Choose a highlighted zone.' :
      (kind === 'move' ? 'That unit can’t move right now.' : 'That card can’t be played right now.'))
    return
  }
  activeUnit = undefined
  droppedZone = droppedCard = undefined
  if (kind === 'move') {
    pendingMove = { id, zone: destination }
    model.setConfirming(null)
    model.setSelection({ kind: 'unit', ids: [id] })
    queueSync()
    return
  }
  droppedZone = allowed.unit ? { id, destination } : undefined
  droppedCard = allowed.unit ? undefined : id
  model.setConfirming(null)
  model.beginPlay(id)
  queueSync()
}, true)

document.addEventListener('pointercancel', event => {
  if (drag?.pointerId === event.pointerId) resetDrag()
}, true)

document.addEventListener('click', event => {
  if (tools.hidden || !(event.target instanceof Element)) return
  if (performance.now() < suppressClickUntil && event.isTrusted &&
      (event.target === html || event.target.closest('[data-zone], [data-region="your-hand"], [data-hand-edge]'))) {
    suppressClickUntil = 0
    event.preventDefault()
    event.stopImmediatePropagation()
    return
  }
  if (popup.contains(event.target) || !event.isTrusted) return
  const unit = event.target.closest('[data-unit]')
  const foundation = event.target.closest('[data-foundation]')
  activeUnit = unit?.dataset.unit ?? foundation?.dataset.foundation
  if (!unit && event.target.closest('[data-region="your-hand"], [data-hand-edge]')) droppedZone = undefined
  queueSync()
}, true)

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || tools.hidden) return
  drawerPinned = drawerHovered = false
  activeUnit = droppedZone = pendingMove = undefined
  resetDrag()
  updateDrawer()
  queueSync()
})

function finishZoneChoice(model) {
  if (!droppedZone || !model) return
  const { id, destination } = droppedZone
  const selection = model.selection
  if (!model.view.hand.some(card => card.id === id) || !model.myWindow) {
    droppedZone = undefined
  } else if (selection?.kind === 'infiltrate' && selection.card === id) {
    droppedZone = undefined
    const target = { kind: 'zone', zone: destination }
    if (model.isHighlighted(target)) model.clickTarget(target)
  }
}

function selectionPanel(kind) {
  const panels = [...match().querySelectorAll('[data-selection="' + kind + '"]')]
  return panels.find(panel => panel.getClientRects().length) ?? panels[0]
}

const abilityControls = '[data-build-stepper], button[data-act="activate"], button[data-act="volley"], button[data-act="build"], button[data-act="build-workers"]'

function popupControls(kind, workers) {
  const panel = selectionPanel(kind)
  return workers ? (panel ? [panel] : []) : [...(panel?.querySelectorAll(abilityControls) ?? [])]
}

function copyControls(controls, kind, workers) {
  const focused = [...popup.querySelectorAll('button')].indexOf(document.activeElement)
  const copies = controls.map((control, index) => {
    const copy = control.cloneNode(true)
    const current = () => popupControls(kind, workers)[index]
    if (copy.matches('button')) {
      copy.type = 'button'
      copy.dataset.ability = copy.dataset.act
      copy.addEventListener('click', () => {
        current()?.click()
        queueSync()
      })
    } else {
      for (const [buttonIndex, button] of [...copy.querySelectorAll('button')].entries()) {
        button.type = 'button'
        if (button.hasAttribute('data-worker')) {
          button.setAttribute('aria-pressed', String(button.classList.contains('btn-primary')))
        }
        button.addEventListener('click', () => {
          current()?.querySelectorAll('button')[buttonIndex]?.click()
          queueSync()
        })
      }
    }
    return copy
  })
  popup.replaceChildren(...copies)
  if (focused >= 0) popup.querySelectorAll('button')[focused]?.focus({ preventScroll: true })
}

function showUnitAbilities(model) {
  const selection = model?.selection
  const workers = selection?.kind === 'workers' && selection.via.build === activeUnit
  const selected = workers || (selection?.kind === 'unit' && selection.ids.includes(activeUnit))
    || (selection?.kind === 'foundation' && selection.id === activeUnit)
  const id = activeUnit && CSS.escape(activeUnit)
  const anchor = id && find('[data-unit="' + id + '"], [data-foundation="' + id + '"]')
  const rect = anchor?.getBoundingClientRect()
  const visible = rect && rect.bottom > 25 && rect.top < innerHeight - 25
  const controls = selected && visible ? popupControls(selection.kind, workers) : []
  if (!controls.length) {
    popup.hidden = true
    html.classList.remove('griff-unit-popup-open', 'griff-worker-popup-open')
    return
  }
  const signature = selection.kind + controls.map(control => control.outerHTML).join('|')
  if (popup.dataset.actions !== signature) {
    popup.dataset.actions = signature
    copyControls(controls, selection.kind, workers)
  }
  popup.hidden = false
  popup.classList.toggle('griff-unit-popup--workers', workers)
  popup.setAttribute('aria-label', workers ? 'Choose Workers for Build' : 'Unit abilities')
  html.classList.toggle('griff-worker-popup-open', workers)
  html.classList.toggle('griff-unit-popup-open', !workers)
  popup.style.left = Math.max(6, Math.min(rect.left, innerWidth - popup.offsetWidth - 6)) + 'px'
  const below = rect.bottom + 4
  popup.style.top = (below + popup.offsetHeight < innerHeight ? below :
    Math.max(26, rect.top - popup.offsetHeight - 4)) + 'px'
}

function updateRound(model) {
  const status = find('[data-region="your-panel"]')
  const compact = !find('[data-region="top-bar"]')
  mobileRound.hidden = !compact
  if (compact && status) {
    if (status.nextElementSibling !== mobileRound) status.after(mobileRound)
    const text = 'Round ' + model.view.round + ' · ' + model.turnPill.text
    if (mobileRound.textContent !== text) mobileRound.textContent = text
  }
}

function updateTurnHelp() {
  const panel = find('[data-help-panel]')
  const anchor = find('[data-help-contextual]')
  if (!panel || !anchor || typeof panel.showPopover !== 'function') return
  const rect = anchor.getBoundingClientRect()
  if (rect.height === 0) return
  panel.setAttribute('popover', 'manual')
  if (!panel.matches(':popover-open')) panel.showPopover()
  const margin = 6
  const right = Math.max(margin, innerWidth - rect.right)
  const top = Math.max(margin, Math.min(rect.top - panel.offsetHeight - margin,
    innerHeight - panel.offsetHeight - margin))
  panel.style.setProperty('--griff-help-right', right + 'px')
  panel.style.setProperty('--griff-help-top', top + 'px')
}

function sync() {
  nextSync = 0
  const model = landscape.matches && tableModel()
  const enabled = !!model
  html.classList.toggle('griff-landscape', enabled)
  tools.hidden = !enabled
  if (!enabled) {
    popup.hidden = notice.hidden = mobileRound.hidden = true
    const panel = find('[data-help-panel][popover]')
    if (panel?.matches(':popover-open')) panel.hidePopover()
    panel?.removeAttribute('popover')
    pendingMove = undefined
    updateBankTarget(null)
    finishOpeningBank(null)
    drawerPinned = drawerHovered = false
    resetDrag()
    updateDrawer()
    return
  }
  const nav = root.querySelector('header:has(nav)')
  html.style.setProperty('--griff-nav-height', (nav?.offsetHeight ?? 0) + 'px')
  updateRound(model)
  updateBankTarget(model)
  finishOpeningBank(model)
  updateTurnHelp()
  for (const unit of match().querySelectorAll('[data-unit]')) {
    unit.toggleAttribute('data-griff-movable', !!movement(unit.dataset.unit, model))
  }
  finishMove(model)
  finishZoneChoice(model)
  if (droppedCard) {
    const selection = model.selection
    if (selection?.kind === 'targeting' && selection.card === droppedCard) {
      say('Choose a highlighted target.')
      droppedCard = undefined
    } else if (!model.view.hand.some(card => card.id === droppedCard) || !model.myWindow) {
      droppedCard = undefined
    }
  }
  showUnitAbilities(model)
}

function queueSync() {
  if (!nextSync) nextSync = requestAnimationFrame(sync)
}

new MutationObserver(queueSync).observe(root, {
  childList: true, subtree: true, attributes: true,
  attributeFilter: ['data-phase', 'data-my-window', 'data-actor', 'data-zone-glow', 'data-card-face'],
})
document.addEventListener('scroll', queueSync, true)
window.addEventListener('resize', queueSync)
landscape.addEventListener('change', queueSync)
queueSync()
