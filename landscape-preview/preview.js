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

function resetDrag() {
  if (drag?.moving && html.hasPointerCapture(drag.pointerId)) html.releasePointerCapture(drag.pointerId)
  drag = undefined
  cancelAnimationFrame(nextScroll)
  nextScroll = 0
  ghost.hidden = true
  for (const zone of zones()) zone.classList.remove('griff-drop-zone', 'griff-over-zone')
}

function zoneAt(x, y) {
  return document.elementFromPoint(x, y)?.closest('[data-zone]') || null
}

function paintDrag() {
  if (!drag?.moving) return
  const { x, y, allowed } = drag
  const over = zoneAt(x, y)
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
  if (!event.target.closest('[data-region="your-hand"], [data-hand-edge]') ||
      event.target.closest('button[aria-label^="Inspect"], button[aria-label^="Card details"]')) return
  const model = tableModel()
  const card = model && handCard(event.target, model)
  const allowed = card && placement(card.id, model)
  if (allowed) drag = {
    id: card.id, pointerId: event.pointerId, x0: event.clientX, y0: event.clientY, allowed,
  }
}, true)

document.addEventListener('dragstart', event => {
  if (drag && event.target instanceof Element && event.target.closest('[data-region="your-hand"]')) {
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
  const { id, moving } = drag
  const zone = zoneAt(event.clientX, event.clientY)
  resetDrag()
  if (!moving) return
  suppressClickUntil = performance.now() + 350
  const model = tableModel()
  const allowed = placement(id, model)
  const destination = Number(zone?.dataset.zone)
  if (!allowed || !allowed.zones.has(destination)) {
    if (zone) say(allowed ? 'Choose a highlighted zone.' : 'That card can’t be played right now.')
    return
  }
  activeUnit = undefined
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
      !event.target.closest('.griff-tools, .griff-unit-popup')) {
    suppressClickUntil = 0
    event.preventDefault()
    event.stopImmediatePropagation()
    return
  }
  if (popup.contains(event.target)) return
  const unit = event.target.closest('[data-unit]')
  activeUnit = unit?.dataset.unit
  if (!unit && event.target.closest('[data-region="your-hand"], [data-hand-edge]')) droppedZone = undefined
  queueSync()
}, true)

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || tools.hidden) return
  drawerPinned = drawerHovered = false
  activeUnit = droppedZone = undefined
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

function showUnitAbilities(model) {
  const selection = model?.selection
  const anchor = activeUnit && find('[data-unit="' + CSS.escape(activeUnit) + '"]')
  const abilities = (selection?.kind === 'unit' && selection.ids.includes(activeUnit) && anchor)
    ? [...match().querySelectorAll('[data-selection="unit"] :is([data-act="activate"], [data-act="volley"])')]
        .filter(button => !button.disabled)
    : []
  const rect = anchor?.getBoundingClientRect()
  const visible = rect && rect.bottom > 25 && rect.top < innerHeight - 25
  if (!abilities.length || !visible) {
    popup.hidden = true
    html.classList.remove('griff-unit-popup-open')
    return
  }
  const unique = [...new Map(abilities.map(button => [button.textContent, button])).values()]
  const label = unique.map(button => button.textContent.trim()).join('|')
  if (label !== popup.dataset.actions) {
    popup.dataset.actions = label
    popup.replaceChildren(...unique.map(button => {
      const option = document.createElement('button')
      option.type = 'button'
      option.textContent = button.textContent
      option.dataset.ability = button.dataset.act
      option.addEventListener('click', () => {
        const source = [...match().querySelectorAll('[data-selection="unit"] :is([data-act="activate"], [data-act="volley"])')]
          .find(candidate => !candidate.disabled && candidate.textContent === option.textContent)
        source?.click()
        activeUnit = undefined
        queueSync()
      })
      return option
    }))
  }
  popup.hidden = false
  html.classList.add('griff-unit-popup-open')
  popup.style.left = Math.max(6, Math.min(rect.left, innerWidth - popup.offsetWidth - 6)) + 'px'
  const below = rect.bottom + 4
  popup.style.top = (below + popup.offsetHeight < innerHeight ? below :
    Math.max(26, rect.top - popup.offsetHeight - 4)) + 'px'
}

function sync() {
  nextSync = 0
  const model = landscape.matches && tableModel()
  const enabled = !!model
  html.classList.toggle('griff-landscape', enabled)
  tools.hidden = !enabled
  if (!enabled) {
    popup.hidden = notice.hidden = true
    drawerPinned = drawerHovered = false
    resetDrag()
    updateDrawer()
    return
  }
  const nav = root.querySelector('header:has(nav)')
  html.style.setProperty('--griff-nav-height', (nav?.offsetHeight ?? 0) + 'px')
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
