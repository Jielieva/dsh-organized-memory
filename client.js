/* Browser half of organized-memory: a sidebar "Memory" page and a Plugins-page shortcut. */
window.__ModuleLoader__.load({
  id: '@local/dsh-organized-memory',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'organized-memory'
    const CHANNEL = '/organized-memory'
    const STYLE_ID = 'dsh-organized-memory-styles'
    const CATEGORY_IDS = ['identity', 'preference', 'rule', 'project', 'knowledge', 'other']
    const TIER_IDS = ['temporary', 'longterm', 'important', 'permanent']
    const TIER_RANK = { temporary: 1, longterm: 2, important: 3, permanent: 4 }
    const TIER_STAR_RADIUS = { temporary: 2.2, longterm: 3.4, important: 4.8, permanent: 6.2 }
    const TIER_BASE_STABILITY = { temporary: 2, longterm: 14, important: 30, permanent: Infinity }
    const TIER_MAX_STABILITY = { temporary: 30, longterm: 180, important: 365, permanent: Infinity }
    const STAR_MAP_LIMIT = 220
    const STAR_MAP_WIDTH = 1000
    const STAR_MAP_HEIGHT = 800
    const STAR_MAP_CLUSTERS = [
      { id: 'identity', x: 170, y: 230, labelY: 56 },
      { id: 'preference', x: 500, y: 205, labelY: 56 },
      { id: 'rule', x: 830, y: 230, labelY: 56 },
      { id: 'project', x: 170, y: 565, labelY: 780 },
      { id: 'knowledge', x: 500, y: 590, labelY: 780 },
      { id: 'other', x: 830, y: 565, labelY: 780 },
    ]

    const dicts = {
      en: {
        'nav.label': 'Memory',
        'page.title': 'Memory',
        'page.subtitle': 'Shared long-term memory across conversations. Four tiers have their own colors and follow a forgetting curve; in the star map each memory is a star whose color and size show its tier, brightness shows its retention, and categories form constellations.',
        'page.entries': 'Memories',
        'page.add': 'Add memory',
        'page.refresh': 'Refresh',
        'page.tidy': 'Tidy',
        'page.loading': 'Loading memory…',
        'page.empty': 'No memories yet',
        'page.emptyHint': 'Ask the assistant to remember something in a conversation, or add an entry here.',
        'page.noMatch': 'No entries match',
        'page.noMatchHint': 'Try another search or clear the filters.',
        'page.note': 'Memory is shared by every conversation; manual edits apply immediately. Temporary and long-term entries fade by the forgetting curve; important and permanent entries are never forgotten automatically. Forgotten entries are archived in memory-archive.json.',
        'page.loadError': 'Could not load memory',
        'page.loadErrorHint': 'Check that the plugin is active, then retry.',
        'page.retry': 'Retry',
        'page.clearFilters': 'Clear search and filters',
        'page.stale': 'Could not refresh memory; showing the last loaded data.',
        'page.dismiss': 'Dismiss',
        'page.search': 'Search memory',
        'page.searchPlaceholder': 'Search title, content, or tags…',
        'page.filter': 'Filter by category',
        'page.filterTier': 'Filter by tier',
        'page.sort': 'Sort',
        'page.sortUpdated': 'Recently updated',
        'page.sortImportance': 'By tier',
        'page.all': 'All',
        'page.allTiers': 'All tiers',
        'page.view': 'View',
        'page.viewList': 'List',
        'page.viewMap': 'Star map',
        'select.count': 'Selected',
        'select.merge': 'Merge selected',
        'select.clear': 'Clear selection',
        'select.hint': 'Select at least two entries to merge.',
        'merge.title': 'Merge selected memories',
        'merge.target': 'Target entry',
        'merge.confirm': 'Merge',
        'merge.cancel': 'Cancel',
        'merge.hintEdit': 'Pick the target entry, then edit the final title, content, tags, category, and tier. Merging removes the other selected entries.',
        'merge.required': 'The merged title and content must not be empty.',
        'merge.targetInvalid': 'The target entry is no longer selected. Re-select it or reopen Merge.',
        'merge.finalTitle': 'Merged title',
        'merge.finalContent': 'Merged content',
        'merge.finalTags': 'Merged tags (comma separated)',
        'merge.finalCategory': 'Merged category',
        'merge.finalImportance': 'Merged tier',
        'card.select': 'Select this memory',
        'card.tier': 'Tier',
        'card.updated': 'Updated',
        'card.nextReview': 'Next review',
        'card.due': 'Review due',
        'card.retention': 'Retention',
        'card.reviews': 'Reviews',
        'card.source': 'Source session',
        'card.compressed': 'Auto-compressed',
        'card.edit': 'Edit',
        'card.delete': 'Delete',
        'card.confirmDelete': 'Delete',
        'card.cancel': 'Cancel',
        'card.deleteHint': 'Delete this entry? The model will no longer remember it.',
        'card.expand': 'Show full text',
        'card.collapse': 'Show less',
        'editor.addTitle': 'Add memory',
        'editor.editTitle': 'Edit memory',
        'editor.category': 'Category',
        'editor.title': 'Title',
        'editor.titlePlaceholder': 'Short label, e.g. Reply style',
        'editor.content': 'Content',
        'editor.contentPlaceholder': 'One self-contained fact worth remembering',
        'editor.tags': 'Tags (comma separated)',
        'editor.tagsPlaceholder': 'e.g. preference, tool',
        'editor.tier': 'Tier',
        'editor.tierHint': 'Temporary fades after about 6 days without review; long-term fades after about 6 weeks; important and permanent are never forgotten automatically.',
        'editor.save': 'Save',
        'editor.saving': 'Saving…',
        'editor.cancel': 'Cancel',
        'editor.required': 'Category, title, and content are required.',
        'editor.tagsLimit': 'At most 8 tags are allowed; each tag may be at most 32 characters.',
        'editor.dedupeHint': 'An existing entry with the same category and title is updated instead of creating a duplicate.',
        'notice.saved': 'Memory saved.',
        'notice.updatedExisting': 'An existing entry matched, so it was updated instead of creating a duplicate.',
        'notice.hiddenSuffix': ' It is hidden by the current search or filter.',
        'notice.deleted': 'Memory deleted.',
        'notice.merged': 'Memories merged.',
        'notice.tidied': 'Memory tidied.',
        'notice.tidyNone': 'Memory is already tidy; no duplicates or compressible low-tier entries were found.',
        'notice.mergedLabel': 'Merged equivalent entries',
        'notice.compressedLabel': 'Compressed low-tier entries',
        'notice.forgottenLabel': 'Forgotten by the curve',
        'notice.demotedLabel': 'Demoted to temporary',
        'error.duplicate': 'Another entry already uses this category and title. Edit that entry instead, or choose another title.',
        'error.secret': 'The content looks like it contains a credential (key, token, or password). Remove the secret and try again.',
        'error.conflict': 'This entry changed while you were editing it. Cancel, refresh, and reopen the editor to see the latest version.',
        'error.notFound': 'That entry no longer exists; it may have been deleted. The list has been refreshed.',
        'error.invalid': 'The entry does not meet the rules. Check the category, length limits, tags, and tier.',
        'error.internal': 'The operation failed. Please try again.',
        'error.unknown': 'Something went wrong.',
        'bundle.hint': 'View and edit every memory entry in the Memory page from the left sidebar.',
        'bundle.open': 'Open Memory',
        'category.identity': 'Identity & background',
        'category.preference': 'Preferences & habits',
        'category.rule': 'Rules & requests',
        'category.project': 'Projects & work',
        'category.knowledge': 'Knowledge & references',
        'category.other': 'Other',
        'tier.temporary': 'Temporary',
        'tier.longterm': 'Long-term',
        'tier.important': 'Important',
        'tier.permanent': 'Permanent',
        'review.never': 'Never forgotten',
        'review.due': 'Due for review',
        'review.scheduled': 'Next review',
        'star.title': 'Memory star map',
        'star.hint': 'Each star is one memory. Color and size show its tier, brightness shows its retention, and stars are grouped into constellations by category. Click a star to open its full details beside the map; the whole page scrolls so the star map and details can both expand fully.',
        'star.legend': 'Legend',
        'star.legendSize': 'Color and size = tier',
        'star.legendBrightness': 'Brightness = retention',
        'star.legendColor': 'Constellation = category',
        'star.truncatedHint': 'Showing a subset; narrow the search or filters to see the rest.',
        'star.selected': 'Selected star',
        'star.noneSelected': 'Click a star to see its memory.',
        'star.empty': 'No stars match',
        'star.emptyHint': 'Try another search or clear the filters.',
        'star.edit': 'Edit this memory',
        'star.openList': 'Open list view',
        'star.retentionNow': 'retention now',
      },
      zh: {
        'nav.label': '记忆',
        'page.title': '记忆',
        'page.subtitle': '所有对话共享的长期记忆。四个档位各有颜色并按遗忘曲线管理；星图里每颗星是一条记忆，颜色和大小表示档位、亮度表示保持率，分类形成星座。',
        'page.entries': '记忆数量',
        'page.add': '新增记忆',
        'page.refresh': '刷新',
        'page.tidy': '整理',
        'page.loading': '正在加载记忆…',
        'page.empty': '还没有记忆',
        'page.emptyHint': '在对话里对助手说「记住…」，或在这里新增一条。',
        'page.noMatch': '没有符合条件的条目',
        'page.noMatchHint': '换个关键词，或清除筛选条件。',
        'page.note': '记忆由所有对话共享；在这里手动修改会立即生效。临时和长期条目会按遗忘曲线衰减；重要和永久条目不会被自动遗忘。被遗忘的条目归档在 memory-archive.json。',
        'page.loadError': '无法加载记忆',
        'page.loadErrorHint': '请确认插件已启用，然后重试。',
        'page.retry': '重试',
        'page.clearFilters': '清空搜索和筛选',
        'page.stale': '无法刷新记忆，当前显示的是上次加载的数据。',
        'page.dismiss': '关闭',
        'page.search': '搜索记忆',
        'page.searchPlaceholder': '搜索标题、内容或标签…',
        'page.filter': '按分类筛选',
        'page.filterTier': '按档位筛选',
        'page.sort': '排序',
        'page.sortUpdated': '最近更新',
        'page.sortImportance': '按档位',
        'page.all': '全部',
        'page.allTiers': '全部档位',
        'page.view': '视图',
        'page.viewList': '列表',
        'page.viewMap': '星图',
        'select.count': '已选',
        'select.merge': '合并所选',
        'select.clear': '取消选择',
        'select.hint': '至少选择两条才能合并。',
        'merge.title': '合并所选记忆',
        'merge.target': '保留为目标',
        'merge.confirm': '确认合并',
        'merge.cancel': '取消',
        'merge.hintEdit': '先选择保留哪一条作为目标，再修改合并后的标题、内容、标签、分类和档位。合并会删除其余已选条目。',
        'merge.required': '合并后的标题和内容不能为空。',
        'merge.targetInvalid': '作为目标的条目已不在选中范围内，请重新选择或重新打开合并。',
        'merge.finalTitle': '合并后的标题',
        'merge.finalContent': '合并后的内容',
        'merge.finalTags': '合并后的标签（用逗号分隔）',
        'merge.finalCategory': '合并后的分类',
        'merge.finalImportance': '合并后的档位',
        'card.select': '选择这条记忆',
        'card.tier': '档位',
        'card.updated': '更新于',
        'card.nextReview': '下次复习',
        'card.due': '待复习',
        'card.retention': '保持率',
        'card.reviews': '复习',
        'card.source': '来源会话',
        'card.compressed': '已自动压缩',
        'card.edit': '编辑',
        'card.delete': '删除',
        'card.confirmDelete': '确认删除',
        'card.cancel': '取消',
        'card.deleteHint': '删除这条记忆？删除后模型将不再记得它。',
        'card.expand': '展开全文',
        'card.collapse': '收起',
        'editor.addTitle': '新增记忆',
        'editor.editTitle': '编辑记忆',
        'editor.category': '分类',
        'editor.title': '标题',
        'editor.titlePlaceholder': '简短的主题，例如：回复风格',
        'editor.content': '内容',
        'editor.contentPlaceholder': '写一条独立、可复用的事实',
        'editor.tags': '标签（用逗号分隔）',
        'editor.tagsPlaceholder': '例如：偏好, 工具',
        'editor.tier': '档位',
        'editor.tierHint': '临时：约 6 天未复习会被遗忘；长期：约 6 周未复习会降级并最终遗忘；重要和永久不会被自动遗忘。',
        'editor.save': '保存',
        'editor.saving': '正在保存…',
        'editor.cancel': '取消',
        'editor.required': '分类、标题和内容都不能为空。',
        'editor.tagsLimit': '最多 8 个标签，每个标签最多 32 个字符。',
        'editor.dedupeHint': '同一分类下标题相同时，会更新已有条目而不是新建重复项。',
        'notice.saved': '已保存记忆。',
        'notice.updatedExisting': '已有匹配的条目，已更新该条目而未新建重复项。',
        'notice.hiddenSuffix': '（当前搜索或筛选下不显示）',
        'notice.deleted': '已删除记忆。',
        'notice.merged': '已合并所选记忆。',
        'notice.tidied': '已整理记忆。',
        'notice.tidyNone': '记忆已经整理好：没有发现重复条目或可压缩的低档位条目。',
        'notice.mergedLabel': '合并等价条目',
        'notice.compressedLabel': '压缩低档位条目',
        'notice.forgottenLabel': '按遗忘曲线遗忘',
        'notice.demotedLabel': '已降为临时',
        'error.duplicate': '同一分类下已有同名条目。请直接编辑那一条，或换一个标题。',
        'error.secret': '内容看起来包含凭据（密钥、令牌或密码），记忆库拒绝保存。请移除敏感内容后再试。',
        'error.conflict': '这条记忆在你编辑期间已被更新。请取消编辑，刷新后重新打开以查看最新内容。',
        'error.notFound': '找不到这条记忆，可能已被删除；列表已刷新。',
        'error.invalid': '内容不符合规则。请检查分类、长度限制、标签和档位。',
        'error.internal': '操作失败，请稍后重试。',
        'error.unknown': '发生了未知错误。',
        'bundle.hint': '在左侧边栏的「记忆」页面查看和编辑每一条记忆。',
        'bundle.open': '打开记忆页面',
        'category.identity': '身份与背景',
        'category.preference': '偏好与习惯',
        'category.rule': '约定与要求',
        'category.project': '项目与工作',
        'category.knowledge': '知识与资料',
        'category.other': '其他',
        'tier.temporary': '临时',
        'tier.longterm': '长期',
        'tier.important': '重要',
        'tier.permanent': '永久',
        'review.never': '永不遗忘',
        'review.due': '待复习',
        'review.scheduled': '下次复习',
        'star.title': '记忆星图',
        'star.hint': '每颗星是一条记忆：颜色和大小表示档位，亮度表示保持率，星星按分类聚成星座。点击星星可在星图旁查看完整详情；页面整体可滚动，星图和详情都会完整展开。',
        'star.legend': '图例',
        'star.legendSize': '颜色和大小 = 档位',
        'star.legendBrightness': '亮度 = 保持率',
        'star.legendColor': '星座 = 分类',
        'star.truncatedHint': '当前仅显示部分星；缩小搜索或筛选范围可查看其余。',
        'star.selected': '选中的星',
        'star.noneSelected': '点击一颗星查看对应记忆。',
        'star.empty': '没有符合条件的星',
        'star.emptyHint': '换个关键词，或清除筛选条件。',
        'star.edit': '编辑这条记忆',
        'star.openList': '打开列表视图',
        'star.retentionNow': '当前保持率',
      },
    }

    function serviceOf(ctx, name) {
      try {
        const viaGet = ctx && typeof ctx.get === 'function' ? ctx.get(name) : undefined
        if (viaGet !== null && viaGet !== undefined) return viaGet
      } catch {}
      try {
        const viaProperty = ctx ? ctx[name] : undefined
        if (viaProperty !== null && viaProperty !== undefined) return viaProperty
      } catch {}
      return null
    }

    function unwrap(result) {
      if (result && result.ok === true) return result.value
      const failure = result && result.error ? result.error : null
      const error = new Error(failure && failure.message ? failure.message : 'Request failed')
      error.code = failure && failure.code ? failure.code : 'INTERNAL'
      throw error
    }

    function createRpc(ctx) {
      return async function rpc(method, payload, signal) {
        const connection = serviceOf(ctx, 'connection')
        if (connection && connection.rpc && typeof connection.rpc.call === 'function') {
          return unwrap(await connection.rpc.call(CHANNEL, method, payload || {}, signal))
        }
        const rpcId = 'organized-memory-' + Date.now() + '-' + Math.random().toString(36).slice(2)
        const response = await fetch(CHANNEL + '/' + method, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ type: 'client-request', rpcId, method, payload: payload || {} }),
          signal,
        })
        if (!response.ok) throw new Error('HTTP ' + response.status)
        const body = await response.json()
        if (!body || body.type !== 'server-response') throw new Error('Bad response envelope')
        return unwrap(body.result)
      }
    }

    function parseTags(value) {
      const seen = new Set()
      const tags = []
      String(value == null ? '' : value).split(/[,，\n]/).forEach(part => {
        const tag = part.replace(/\s+/g, ' ').trim()
        if (!tag) return
        const key = tag.toLowerCase()
        if (seen.has(key)) return
        seen.add(key)
        tags.push(tag)
      })
      return tags
    }

    function formatTime(iso) {
      const date = iso ? new Date(iso) : null
      if (!date || Number.isNaN(date.getTime())) return iso ? String(iso) : ''
      const pad = value => String(value).padStart(2, '0')
      return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
        + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
    }

    function timeValue(iso) {
      const value = iso ? Date.parse(iso) : 0
      return Number.isFinite(value) ? value : 0
    }

    function tierOf(entry) {
      if (entry && typeof entry.tier === 'string' && TIER_RANK[entry.tier]) return entry.tier
      const legacy = entry && entry.importance !== undefined ? Number(entry.importance) : NaN
      if (Number.isFinite(legacy)) {
        if (legacy <= 2) return 'temporary'
        if (legacy === 3) return 'longterm'
        if (legacy === 4) return 'important'
        return 'permanent'
      }
      return 'longterm'
    }

    /** Client-side copy of the forgetting curve, using stabilityDays returned by the Host. */
    function retentionNow(entry, nowMs) {
      const tier = tierOf(entry)
      if (!entry || tier === 'permanent') return 1
      const review = entry.review || {}
      let stability = Number(review.stabilityDays)
      if (!Number.isFinite(stability) || stability <= 0) {
        const count = Math.max(0, Math.min(64, Number.isInteger(entry.reviewCount) ? entry.reviewCount : 0))
        stability = Math.min(TIER_MAX_STABILITY[tier] || 30, (TIER_BASE_STABILITY[tier] || 2) * Math.pow(2, count))
      }
      const base = Date.parse(entry.lastReviewedAt || entry.updatedAt || '')
      if (Number.isFinite(stability) && stability > 0 && Number.isFinite(base)) {
        const elapsedDays = Math.max(0, (nowMs - base) / 86400000)
        return Math.max(0, Math.min(1, Math.exp(-elapsedDays / stability)))
      }
      if (Number.isFinite(Number(review.retention))) return Math.max(0, Math.min(1, Number(review.retention)))
      return 1
    }

    function isDue(entry, nowMs) {
      if (!entry || tierOf(entry) === 'permanent') return false
      const nextText = entry.nextReviewAt || (entry.review && entry.review.nextReviewAt)
      const next = nextText ? Date.parse(nextText) : NaN
      if (Number.isFinite(next)) return nowMs >= next
      if (entry.review && typeof entry.review.due === 'boolean') return entry.review.due
      return false
    }

    function buildBackgroundStars() {
      let seed = 20260517
      const random = function () {
        seed = (seed * 1664525 + 1013904223) >>> 0
        return seed / 4294967296
      }
      const stars = []
      for (let index = 0; index < 95; index += 1) {
        stars.push({
          x: 18 + random() * (STAR_MAP_WIDTH - 36),
          y: 16 + random() * (STAR_MAP_HEIGHT - 32),
          r: 0.35 + random() * 0.9,
          opacity: 0.12 + random() * 0.28,
        })
      }
      return stars
    }

    const BACKGROUND_STARS = buildBackgroundStars()

    function buildStarMap(entries, nowMs) {
      const sorted = (entries || []).slice().sort(function (a, b) {
        const byTier = (TIER_RANK[tierOf(b)] || 0) - (TIER_RANK[tierOf(a)] || 0)
        if (byTier !== 0) return byTier
        const byTime = timeValue(b.updatedAt) - timeValue(a.updatedAt)
        if (byTime !== 0) return byTime
        return String(a.id).localeCompare(String(b.id))
      })
      const shown = sorted.slice(0, STAR_MAP_LIMIT)
      const byCategory = {}
      CATEGORY_IDS.forEach(function (id) { byCategory[id] = [] })
      shown.forEach(function (entry) {
        const category = byCategory[entry.category] ? entry.category : 'other'
        byCategory[category].push(entry)
      })
      const stars = []
      const groups = []
      STAR_MAP_CLUSTERS.forEach(function (cluster, clusterIndex) {
        const group = byCategory[cluster.id] || []
        if (group.length === 0) return
        const placed = group.map(function (entry, index) {
          const tier = tierOf(entry)
          let x = cluster.x
          let y = cluster.y
          if (group.length > 1) {
            const radius = 22 + 116 * Math.sqrt((index + 0.5) / group.length)
            const angle = index * 2.399963229728653 + clusterIndex * 0.7
            x = cluster.x + Math.cos(angle) * radius
            y = cluster.y + Math.sin(angle) * radius * 0.78
          }
          return {
            entry: entry,
            tier: tier,
            retention: retentionNow(entry, nowMs),
            radius: TIER_STAR_RADIUS[tier] || 3,
            x: x,
            y: y,
            angle: index,
            due: isDue(entry, nowMs),
          }
        })
        const order = placed.slice().sort(function (a, b) { return a.angle - b.angle })
        let path = ''
        order.forEach(function (star, index) {
          path += (index === 0 ? 'M' : 'L') + star.x.toFixed(1) + ' ' + star.y.toFixed(1) + ' '
        })
        groups.push({
          id: cluster.id,
          x: cluster.x,
          y: cluster.y,
          labelY: cluster.labelY,
          count: group.length,
          path: order.length > 1 ? path.trim() : '',
        })
        placed.forEach(function (star) { stars.push(star) })
      })
      return { stars: stars, groups: groups, total: sorted.length, shown: shown.length, truncated: sorted.length > shown.length }
    }

    function filterEntries(entries, options) {
      const input = options || {}
      const category = input.category || 'all'
      const tier = input.tier || 'all'
      const sort = input.sort || 'updated'
      const terms = String(input.query || '').trim().toLowerCase().split(/\s+/).filter(Boolean)
      const filtered = (entries || []).filter(entry => {
        if (category !== 'all' && entry.category !== category) return false
        if (tier !== 'all' && tierOf(entry) !== tier) return false
        if (terms.length === 0) return true
        const fields = [
          String(entry.title || '').toLowerCase(),
          String(entry.content || '').toLowerCase(),
          (entry.tags || []).join(' ').toLowerCase(),
        ]
        return terms.every(term => fields.some(field => field.includes(term)))
      })
      return filtered.slice().sort((a, b) => {
        const tierDiff = (TIER_RANK[tierOf(b)] || 0) - (TIER_RANK[tierOf(a)] || 0)
        if (sort === 'importance' && tierDiff !== 0) return tierDiff
        const byTime = timeValue(b.updatedAt) - timeValue(a.updatedAt)
        if (byTime !== 0) return byTime
        if (tierDiff !== 0) return tierDiff
        return String(a.id).localeCompare(String(b.id))
      })
    }

    function localizedError(error, t) {
      const code = error && error.code ? String(error.code) : ''
      const key = {
        DUPLICATE_TITLE: 'error.duplicate',
        SECRET_DETECTED: 'error.secret',
        CONFLICT: 'error.conflict',
        NOT_FOUND: 'error.notFound',
        INVALID_CATEGORY: 'error.invalid',
        INVALID_TITLE: 'error.invalid',
        INVALID_CONTENT: 'error.invalid',
        INVALID_TAGS: 'error.invalid',
        INVALID_IMPORTANCE: 'error.invalid',
        INVALID_TIER: 'error.invalid',
        INVALID_INPUT: 'error.invalid',
        INVALID_ID: 'error.invalid',
        INVALID_QUERY: 'error.invalid',
        INVALID_LIMIT: 'error.invalid',
        BAD_REQUEST: 'error.invalid',
        NOT_LOADED: 'error.internal',
        INTERNAL: 'error.internal',
      }[code]
      if (key) return t(key)
      return error && error.message ? error.message : t('error.unknown')
    }

    function mergeDefaults(target, selectedEntries) {
      const entries = [target].concat(selectedEntries.filter(function (entry) { return entry.id !== target.id }))
      const parts = []
      const seenParts = new Set()
      entries.forEach(function (entry) {
        const part = String(entry.content || '').trim()
        const key = part.toLowerCase()
        if (!part || seenParts.has(key)) return
        seenParts.add(key)
        parts.push(part)
      })
      const tags = []
      const seenTags = new Set()
      entries.forEach(function (entry) {
        (entry.tags || []).forEach(function (tag) {
          const key = String(tag).toLowerCase()
          if (seenTags.has(key)) return
          seenTags.add(key)
          tags.push(tag)
        })
      })
      let tier = 'temporary'
      entries.forEach(function (entry) {
        const candidate = tierOf(entry)
        if ((TIER_RANK[candidate] || 0) > (TIER_RANK[tier] || 0)) tier = candidate
      })
      return {
        title: target.title,
        content: parts.join('\n'),
        tags: tags.join(', '),
        tier: tier,
        category: target.category,
        updatedAt: target.updatedAt,
      }
    }

    const CSS = `
.om-page{--om-tier-temporary:var(--dsw-alias-state-warn-primary);--om-tier-longterm:var(--dsw-alias-brand-primary);--om-tier-important:var(--dsw-alias-state-success-primary);--om-tier-permanent:color-mix(in srgb,var(--dsw-alias-brand-primary) 52%,var(--dsw-alias-state-error-primary));width:100%;max-width:1120px;margin:0 auto;height:100%;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-gutter:stable;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l2) transparent;padding:calc(var(--dsh-frame-top-clearance,0px) + 24px) 40px 96px;box-sizing:border-box;color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.55}
.om-page::-webkit-scrollbar{width:10px}
.om-page::-webkit-scrollbar-track{background:transparent}
.om-page::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l2);border-radius:999px;border:2px solid transparent;background-clip:padding-box}
.om-page::-webkit-scrollbar-thumb:hover{background:var(--dsw-alias-border-l1);border:2px solid transparent;background-clip:padding-box}
.om-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:18px}
.om-title{margin:0;font-size:24px;line-height:1.25;font-weight:650;letter-spacing:-.01em}
.om-sub{margin:6px 0 0;color:var(--dsw-alias-label-secondary);font-size:13px;max-width:700px}
.om-head-side{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.om-count{color:var(--dsw-alias-label-secondary);font-size:13px;white-space:nowrap;font-variant-numeric:tabular-nums}
.om-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:34px;padding:0 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;cursor:pointer;white-space:nowrap}
.om-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.om-btn:disabled{opacity:.55;cursor:not-allowed}
.om-btn-primary{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-label-primary));border-color:transparent;color:var(--dsw-alias-label-primary-foreground,var(--dsw-alias-bg-base))}
.om-btn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-label-primary))}
.om-btn-danger{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,var(--dsw-alias-border-l1))}
.om-btn-danger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,transparent)}
.om-btn-small{height:28px;padding:0 10px;font-size:12.5px;border-radius:7px}
.om-btn:focus-visible,.om-input:focus-visible,.om-textarea:focus-visible,.om-select:focus-visible,.om-search:focus-visible,.om-chip:focus-visible,.om-check input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.om-banner{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;border-radius:10px;padding:10px 14px;margin-bottom:14px;font-size:13px;border:1px solid var(--dsw-alias-border-l1)}
.om-banner-error{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 40%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,transparent);color:var(--dsw-alias-state-error-primary)}
.om-banner-ok{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 40%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 9%,transparent);color:var(--dsw-alias-state-success-primary)}
.om-toolbar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
.om-searchwrap{position:relative;flex:1 1 260px;min-width:200px}
.om-search{width:100%;height:36px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);padding:0 12px;font:inherit;font-size:13px}
.om-search::placeholder,.om-input::placeholder,.om-textarea::placeholder{color:var(--dsw-alias-label-tertiary)}
.om-select{height:36px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);padding:0 10px;font:inherit;font-size:13px}
.om-chips{display:flex;flex-wrap:wrap;gap:7px;margin-bottom:14px}
.om-chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 11px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12.5px;cursor:pointer}
.om-chip:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.om-chip[aria-pressed="true"]{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2);font-weight:600}
.om-chip-n{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.om-list{display:flex;flex-direction:column;gap:10px}
.om-card{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:14px 16px}
.om-card[data-selected="true"]{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,var(--dsw-alias-border-l1))}
.om-card[data-tier="temporary"]{border-left:3px solid var(--om-tier-temporary)}
.om-card[data-tier="longterm"]{border-left:3px solid var(--om-tier-longterm)}
.om-card[data-tier="important"]{border-left:3px solid var(--om-tier-important)}
.om-card[data-tier="permanent"]{border-left:3px solid var(--om-tier-permanent)}
.om-card-top{display:flex;align-items:flex-start;gap:10px}
.om-check{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;flex:none;margin-top:1px;cursor:pointer}
.om-check input{width:16px;height:16px;cursor:pointer;accent-color:var(--dsw-alias-brand-primary)}
.om-card-main{flex:1;min-width:0}
.om-card-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.om-card-title{font-weight:600;font-size:15px;overflow-wrap:anywhere;margin:0}
.om-badge{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:999px;font-size:11.5px;font-weight:500;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);white-space:nowrap}
.om-badge[data-category="identity"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);color:var(--dsw-alias-brand-primary)}
.om-badge[data-category="preference"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 13%,transparent);color:var(--dsw-alias-state-success-primary)}
.om-badge[data-category="rule"]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 14%,transparent);color:var(--dsw-alias-state-warn-primary)}
.om-badge[data-category="project"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent);color:var(--dsw-alias-brand-primary)}
.om-badge[data-category="knowledge"]{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.om-badge[data-category="other"]{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.om-pips{display:inline-flex;align-items:center;gap:3px}
.om-pip{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-border-l2)}
.om-pip.on{background:var(--dsw-alias-brand-primary)}
.om-meta{display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:4px;color:var(--dsw-alias-label-secondary);font-size:12px}
.om-content{margin:8px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}
.om-content.clamped{max-height:5.5em;overflow:hidden}
.om-tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.om-tag{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11.5px}
.om-card-tools{display:flex;align-items:flex-start;gap:6px;flex:none;margin-left:4px}
.om-linkbtn{border:0;background:none;color:var(--dsw-alias-brand-primary);font:inherit;font-size:12.5px;cursor:pointer;padding:4px 6px;border-radius:6px;white-space:nowrap}
.om-linkbtn:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent)}
.om-linkbtn.danger{color:var(--dsw-alias-state-error-primary)}
.om-linkbtn.danger:hover{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.om-linkbtn:disabled{opacity:.5;cursor:not-allowed}
.om-linkbtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.om-confirm{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px;padding-top:10px;border-top:1px dashed var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);font-size:12.5px}
.om-panel{border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:16px 18px;margin-bottom:16px}
.om-panel-title{margin:0 0 4px;font-size:15px;font-weight:600}
.om-panel-hint{margin:0 0 12px;color:var(--dsw-alias-label-secondary);font-size:12.5px}
.om-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.om-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.om-field.full{grid-column:1/-1}
.om-field label{font-size:12.5px;color:var(--dsw-alias-label-secondary)}
.om-hint{font-size:12px;color:var(--dsw-alias-label-tertiary)}
.om-input,.om-select,.om-textarea{width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}
.om-input,.om-select{height:36px;padding:0 10px}
.om-textarea{min-height:104px;padding:9px 10px;resize:vertical;line-height:1.55}
.om-form-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:14px;flex-wrap:wrap}
.om-merge-list{display:flex;flex-direction:column;gap:6px;margin-bottom:12px}
.om-merge-opt{display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;cursor:pointer;font-size:13px}
.om-merge-opt[data-checked="true"]{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,transparent)}
.om-merge-opt input{accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.om-merge-opt small{color:var(--dsw-alias-label-tertiary);font-size:11.5px}
.om-empty{border:1px dashed var(--dsw-alias-border-l2);border-radius:12px;padding:40px 24px;text-align:center;color:var(--dsw-alias-label-secondary)}
.om-empty-title{font-size:15px;font-weight:600;color:var(--dsw-alias-label-primary);margin-bottom:4px}
.om-loading{padding:32px 0;text-align:center;color:var(--dsw-alias-label-secondary);font-size:13px}
.om-note{margin-top:18px;color:var(--dsw-alias-label-tertiary);font-size:12px}
.om-selbar{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:30;display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:center;max-width:calc(100vw - 32px);box-sizing:border-box;padding:8px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary);box-shadow:0 8px 28px color-mix(in srgb,var(--dsw-alias-label-primary) 16%,transparent);font-size:13px}
.om-tier{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:999px;font-size:11.5px;font-weight:500;border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.om-tier[data-tier="temporary"]{border-style:dashed;border-color:color-mix(in srgb,var(--om-tier-temporary) 45%,var(--dsw-alias-border-l1));color:var(--om-tier-temporary);background:color-mix(in srgb,var(--om-tier-temporary) 9%,transparent)}
.om-tier[data-tier="longterm"]{border-color:color-mix(in srgb,var(--om-tier-longterm) 45%,var(--dsw-alias-border-l1));color:var(--om-tier-longterm);background:color-mix(in srgb,var(--om-tier-longterm) 9%,transparent)}
.om-tier[data-tier="important"]{border-color:color-mix(in srgb,var(--om-tier-important) 45%,var(--dsw-alias-border-l1));color:var(--om-tier-important);background:color-mix(in srgb,var(--om-tier-important) 9%,transparent)}
.om-tier[data-tier="permanent"]{border-color:color-mix(in srgb,var(--om-tier-permanent) 45%,var(--dsw-alias-border-l1));color:var(--om-tier-permanent);background:color-mix(in srgb,var(--om-tier-permanent) 9%,transparent)}
.om-viewtoggle{display:inline-flex;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;overflow:hidden;background:var(--dsw-alias-bg-layer-1)}
.om-viewtoggle button{height:34px;padding:0 12px;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;cursor:pointer;white-space:nowrap}
.om-viewtoggle button+button{border-left:1px solid var(--dsw-alias-border-l1)}
.om-viewtoggle button[aria-pressed="true"]{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-weight:600}
.om-viewtoggle button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.om-starmap{border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 4%,var(--dsw-alias-bg-layer-1));padding:12px 14px 10px;margin-bottom:12px}
.om-starmap-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:4px}
.om-starmap-title{margin:0;font-size:14px;font-weight:600}
.om-starmap-hint{margin:0;color:var(--dsw-alias-label-tertiary);font-size:12px}
.om-starmap-body{display:grid;grid-template-columns:minmax(0,1fr) minmax(280px,340px);gap:14px;align-items:start}
.om-starmap-map{min-width:0}
.om-star-svg{display:block;width:100%;height:auto;max-height:800px}
.om-star-svg text{font-family:inherit}
.om-star-bg{fill:var(--dsw-alias-label-tertiary);pointer-events:none}
.om-star-cluster[data-category="identity"]{color:var(--dsw-alias-brand-primary)}
.om-star-cluster[data-category="preference"]{color:var(--dsw-alias-state-success-primary)}
.om-star-cluster[data-category="rule"]{color:var(--dsw-alias-state-warn-primary)}
.om-star-cluster[data-category="project"]{color:var(--dsw-alias-brand-primary)}
.om-star-cluster[data-category="knowledge"]{color:var(--dsw-alias-label-primary)}
.om-star-cluster[data-category="other"]{color:var(--dsw-alias-label-secondary)}
.om-star[data-tier="temporary"]{color:var(--om-tier-temporary)}
.om-star[data-tier="longterm"]{color:var(--om-tier-longterm)}
.om-star[data-tier="important"]{color:var(--om-tier-important)}
.om-star[data-tier="permanent"]{color:var(--om-tier-permanent)}
.om-star-orbit{fill:none;stroke:var(--dsw-alias-border-l2);stroke-width:1;stroke-dasharray:2 7;opacity:.35}
.om-star-line{fill:none;stroke:currentColor;stroke-width:1;opacity:.22}
.om-star-label{fill:currentColor;font-size:13px;font-weight:600;letter-spacing:.04em;opacity:.8}
.om-star-count{fill:currentColor;font-size:10.5px;opacity:.5}
.om-star{cursor:pointer;outline:none}
.om-star-core{fill:currentColor}
.om-star-halo{fill:currentColor;pointer-events:none}
.om-star-ring{fill:none;stroke:transparent;stroke-width:1.2}
.om-star[data-selected="true"] .om-star-ring{stroke:var(--dsw-alias-label-primary);stroke-width:1.5;opacity:.9}
.om-star-due{fill:none;stroke:var(--dsw-alias-state-warn-primary);stroke-width:1;opacity:.75;pointer-events:none}
.om-star:hover .om-star-core,.om-star:focus-visible .om-star-core{stroke:var(--dsw-alias-bg-layer-1);stroke-width:1.4}
.om-star:focus-visible .om-star-ring{stroke:var(--dsw-alias-brand-primary);stroke-width:1.5;opacity:1}
.om-star-legend{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;margin:0 4px 6px;color:var(--dsw-alias-label-secondary);font-size:11.5px}
.om-star-legend-title{font-weight:600;color:var(--dsw-alias-label-tertiary)}
.om-star-legend-item{display:inline-flex;align-items:center;gap:5px}
.om-star-legend-dot{display:inline-block;border-radius:50%;background:var(--dsw-alias-label-secondary);flex:none}
.om-star-legend-dot[data-tier="temporary"]{width:4px;height:4px;background:var(--om-tier-temporary)}
.om-star-legend-dot[data-tier="longterm"]{width:7px;height:7px;background:var(--om-tier-longterm)}
.om-star-legend-dot[data-tier="important"]{width:10px;height:10px;background:var(--om-tier-important)}
.om-star-legend-dot[data-tier="permanent"]{width:13px;height:13px;background:var(--om-tier-permanent)}
.om-star-legend-due{width:10px;height:10px;border-radius:50%;border:1px solid var(--dsw-alias-state-warn-primary);background:transparent;display:inline-block}
.om-star-detail{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:12px 14px;min-width:0;display:flex;flex-direction:column;gap:7px}
.om-star-detail-kicker{font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary);font-weight:600}
.om-star-detail-body{display:flex;flex-direction:column;gap:7px;min-width:0}
.om-star-detail-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.om-star-detail-title{margin:0;font-size:15px;font-weight:600;overflow-wrap:anywhere}
.om-star-detail-meta{display:flex;flex-wrap:wrap;gap:4px 12px;color:var(--dsw-alias-label-secondary);font-size:12px}
.om-star-detail-content{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px;border-top:1px dashed var(--dsw-alias-border-l1);padding-top:8px}
.om-star-detail-empty{margin:0;color:var(--dsw-alias-label-tertiary);font-size:12.5px}
.om-star-detail-actions{display:flex;gap:6px;flex-wrap:wrap}
.om-star-truncated{margin:4px 4px 0;color:var(--dsw-alias-label-tertiary);font-size:11.5px}
.om-bundle-card{display:flex;flex-direction:column;gap:8px;padding:4px 0}
.om-bundle-card p{margin:0;color:var(--dsw-alias-label-secondary);font-size:13px}
@media (max-width:900px){.om-starmap-body{grid-template-columns:1fr}}
@media (max-width:760px){.om-page{padding-left:20px;padding-right:20px}.om-grid{grid-template-columns:1fr}.om-card-tools{flex-direction:column;align-items:flex-end}.om-title{font-size:21px}.om-starmap{padding:8px}.om-star-label{font-size:11px}}
`

    function installStyles() {
      if (typeof document === 'undefined') return function () {}
      const existing = document.getElementById(STYLE_ID)
      if (existing && existing.parentNode) existing.parentNode.removeChild(existing)
      const tag = document.createElement('style')
      tag.id = STYLE_ID
      tag.textContent = CSS
      document.head.appendChild(tag)
      return function () {
        if (tag.parentNode) tag.parentNode.removeChild(tag)
      }
    }

    function MemoryNavIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 17
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      },
        h('path', { d: 'M6.5 4.5h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2Z' }),
        h('path', { d: 'M8.5 9h7M8.5 12h7M8.5 15h4' })
      )
    }

    function TierBadge(props) {
      const tier = props.tier || 'longterm'
      const label = props.t('tier.' + tier)
      return h('span', { className: 'om-tier', 'data-tier': tier, title: label }, label)
    }

    function CategoryBadge(props) {
      return h('span', { className: 'om-badge', 'data-category': props.category }, props.t('category.' + props.category))
    }

    function EntryCard(props) {
      const entry = props.entry
      const t = props.t
      const long = entry.content.length > 220 || entry.content.split('\n').length > 4
      const sourceId = entry.source && typeof entry.source.sessionId === 'string' ? entry.source.sessionId : ''
      const locked = props.locked === true
      const titleId = 'om-entry-title-' + entry.id
      return h('article', {
        className: 'om-card', 'data-selected': props.selected ? 'true' : 'false',
        'data-tier': tierOf(entry),
        'aria-labelledby': titleId,
      },
        h('div', { className: 'om-card-top' },
          h('label', { className: 'om-check', title: t('card.select') },
            h('input', {
              type: 'checkbox', checked: props.selected, disabled: props.busy || locked,
              onChange: function () { props.onToggleSelected(entry.id) },
              'aria-label': t('card.select') + ': ' + entry.title,
            })
          ),
          h('div', { className: 'om-card-main' },
            h('div', { className: 'om-card-head' },
              h('h3', { className: 'om-card-title', id: titleId }, entry.title),
              h(CategoryBadge, { category: entry.category, t }),
              entry.compressed === true
                ? h('span', { className: 'om-badge', title: t('card.compressed') }, t('card.compressed'))
                : null,
              h(TierBadge, { tier: tierOf(entry), t: t })
            ),
            h('div', { className: 'om-meta' },
              h('span', null, t('card.updated') + ' ' + formatTime(entry.updatedAt)),
              h('span', null, t('card.retention') + ' ' + Math.round(retentionNow(entry, props.nowMs) * 100) + '%'),
              tierOf(entry) === 'permanent'
                ? h('span', null, t('card.nextReview') + ' ' + t('review.never'))
                : isDue(entry, props.nowMs)
                  ? h('span', null, t('card.due') + ' · ' + formatTime(entry.nextReviewAt || (entry.review && entry.review.nextReviewAt)))
                  : h('span', null, t('card.nextReview') + ' ' + formatTime(entry.nextReviewAt || (entry.review && entry.review.nextReviewAt))),
              sourceId ? h('span', { title: sourceId }, t('card.source') + ' ' + sourceId.slice(0, 8)) : null
            ),
            h('p', { className: 'om-content' + (long && !props.expanded ? ' clamped' : '') }, entry.content),
            long ? h('button', {
              type: 'button', className: 'om-linkbtn',
              onClick: function () { props.onToggleExpanded(entry.id) },
            }, t(props.expanded ? 'card.collapse' : 'card.expand')) : null,
            entry.tags && entry.tags.length ? h('div', { className: 'om-tags' },
              entry.tags.map(tag => h('span', { key: tag, className: 'om-tag' }, tag))
            ) : null
          ),
          h('div', { className: 'om-card-tools' },
            h('button', {
              type: 'button', className: 'om-linkbtn', disabled: props.busy || locked,
              onClick: function () { props.onEdit(entry) },
            }, t('card.edit')),
            h('button', {
              type: 'button', className: 'om-linkbtn danger', disabled: props.busy || locked,
              onClick: function () { props.onAskDelete(entry.id) },
            }, t('card.delete'))
          )
        ),
        props.deleting ? h('div', { className: 'om-confirm' },
          h('span', null, t('card.deleteHint')),
          h('button', {
            type: 'button', className: 'om-btn om-btn-danger om-btn-small', disabled: props.busy || locked,
            onClick: function () { props.onConfirmDelete(entry.id) },
          }, t('card.confirmDelete')),
          h('button', {
            type: 'button', className: 'om-btn om-btn-small', disabled: props.busy || locked,
            onClick: props.onCancelDelete,
          }, t('card.cancel'))
        ) : null
      )
    }

    function EditorForm(props) {
      const editor = props.editor
      const t = props.t
      const busy = props.busy
      const change = field => function (event) {
        const next = Object.assign({}, editor)
        next[field] = event.target.value
        props.onChange(next)
      }
      return h('form', {
        className: 'om-panel',
        onSubmit: function (event) { event.preventDefault(); props.onSave() },
        onKeyDown: function (event) { if (event.key === 'Escape') { event.stopPropagation(); props.onCancel() } },
      },
        h('h2', { className: 'om-panel-title' }, t(editor.id ? 'editor.editTitle' : 'editor.addTitle')),
        h('div', { className: 'om-grid' },
          h('div', { className: 'om-field' },
            h('label', { htmlFor: 'om-edit-category' }, t('editor.category')),
            h('select', { id: 'om-edit-category', className: 'om-select', value: editor.category, onChange: change('category'), disabled: busy },
              CATEGORY_IDS.map(id => h('option', { key: id, value: id }, t('category.' + id)))
            )
          ),
          h('div', { className: 'om-field' },
            h('label', { htmlFor: 'om-edit-tier' }, t('editor.tier')),
            h('select', { id: 'om-edit-tier', className: 'om-select', value: editor.tier || 'longterm', onChange: change('tier'), disabled: busy },
              TIER_IDS.map(id => h('option', { key: id, value: id }, t('tier.' + id)))
            ),
            h('span', { className: 'om-hint' }, t('editor.tierHint'))
          ),
          h('div', { className: 'om-field full' },
            h('label', { htmlFor: 'om-edit-title' }, t('editor.title')),
            h('input', {
              id: 'om-edit-title', className: 'om-input', type: 'text', maxLength: 120, value: editor.title,
              placeholder: t('editor.titlePlaceholder'), onChange: change('title'), disabled: busy, autoFocus: true,
            }),
            h('span', { className: 'om-hint' }, t('editor.dedupeHint'))
          ),
          h('div', { className: 'om-field full' },
            h('label', { htmlFor: 'om-edit-content' }, t('editor.content')),
            h('textarea', {
              id: 'om-edit-content', className: 'om-textarea', maxLength: 2000, rows: 5, value: editor.content,
              placeholder: t('editor.contentPlaceholder'), onChange: change('content'), disabled: busy,
            })
          ),
          h('div', { className: 'om-field full' },
            h('label', { htmlFor: 'om-edit-tags' }, t('editor.tags')),
            h('input', {
              id: 'om-edit-tags', className: 'om-input', type: 'text', value: editor.tags,
              placeholder: t('editor.tagsPlaceholder'), onChange: change('tags'), disabled: busy,
            })
          )
        ),
        h('div', { className: 'om-form-actions' },
          h('button', { type: 'button', className: 'om-btn', onClick: props.onCancel, disabled: busy }, t('editor.cancel')),
          h('button', { type: 'submit', className: 'om-btn om-btn-primary', disabled: busy }, busy ? t('editor.saving') : t('editor.save'))
        )
      )
    }

    function MergePanel(props) {
      const t = props.t
      const draft = props.draft
      if (!draft) return null
      const change = field => function (event) {
        const next = Object.assign({}, draft)
        next[field] = event.target.value
        props.onDraftChange(next)
      }
      return h('form', {
        className: 'om-panel',
        onSubmit: function (event) { event.preventDefault(); props.onConfirm() },
        onKeyDown: function (event) { if (event.key === 'Escape') { event.stopPropagation(); props.onCancel() } },
      },
        h('h2', { className: 'om-panel-title' }, t('merge.title')),
        h('p', { className: 'om-panel-hint' }, t('merge.hintEdit')),
        h('div', { className: 'om-merge-list', role: 'radiogroup', 'aria-label': t('merge.target') },
          props.entries.map(entry => h('label', {
            key: entry.id, className: 'om-merge-opt',
            'data-checked': props.target === entry.id ? 'true' : 'false',
          },
            h('input', {
              type: 'radio', name: 'om-merge-target', checked: props.target === entry.id,
              disabled: props.busy, onChange: function () { props.onPickTarget(entry.id) },
            }),
            h('span', null, entry.title),
            h('small', null, entry.id)
          ))
        ),
        h('div', { className: 'om-grid' },
          h('div', { className: 'om-field' },
            h('label', { htmlFor: 'om-merge-category' }, t('merge.finalCategory')),
            h('select', {
              id: 'om-merge-category', className: 'om-select', value: draft.category,
              disabled: props.busy, onChange: change('category'),
            }, CATEGORY_IDS.map(id => h('option', { key: id, value: id }, t('category.' + id))))
          ),
          h('div', { className: 'om-field' },
            h('label', { htmlFor: 'om-merge-tier' }, t('merge.finalImportance')),
            h('select', {
              id: 'om-merge-tier', className: 'om-select', value: draft.tier || 'longterm',
              disabled: props.busy, onChange: change('tier'),
            }, TIER_IDS.map(id => h('option', { key: id, value: id }, t('tier.' + id))))
          ),
          h('div', { className: 'om-field full' },
            h('label', { htmlFor: 'om-merge-title' }, t('merge.finalTitle')),
            h('input', {
              id: 'om-merge-title', className: 'om-input', type: 'text', maxLength: 120,
              value: draft.title, disabled: props.busy, onChange: change('title'),
            })
          ),
          h('div', { className: 'om-field full' },
            h('label', { htmlFor: 'om-merge-content' }, t('merge.finalContent')),
            h('textarea', {
              id: 'om-merge-content', className: 'om-textarea', rows: 5, maxLength: 2000,
              value: draft.content, disabled: props.busy, onChange: change('content'),
            })
          ),
          h('div', { className: 'om-field full' },
            h('label', { htmlFor: 'om-merge-tags' }, t('merge.finalTags')),
            h('input', {
              id: 'om-merge-tags', className: 'om-input', type: 'text', value: draft.tags,
              disabled: props.busy, onChange: change('tags'),
            })
          )
        ),
        h('div', { className: 'om-form-actions' },
          h('button', { type: 'button', className: 'om-btn', onClick: props.onCancel, disabled: props.busy }, t('merge.cancel')),
          h('button', {
            type: 'submit', className: 'om-btn om-btn-primary',
            disabled: props.busy || !props.target || props.targetValid === false,
          }, t('merge.confirm'))
        )
      )
    }

    function StarMap(props) {
      const t = props.t
      const nowMs = props.nowMs
      const layout = useMemo(function () {
        return buildStarMap(props.entries, nowMs)
      }, [props.entries, nowMs])
      const detailRef = useRef(null)
      const previousSelectedRef = useRef('')
      useEffect(function () {
        const previous = previousSelectedRef.current
        previousSelectedRef.current = props.selectedId
        if (!props.selectedId || props.selectedId === previous) return
        if (typeof window === 'undefined' || window.innerWidth > 900) return
        const node = detailRef.current
        if (node && typeof node.scrollIntoView === 'function') {
          node.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
        }
      }, [props.selectedId])
      const selected = layout.stars.find(function (star) { return star.entry.id === props.selectedId }) || null
      const clusterNodes = layout.groups.map(function (group) {
        return h('g', { key: group.id, className: 'om-star-cluster', 'data-category': group.id },
          h('ellipse', { className: 'om-star-orbit', cx: group.x, cy: group.y, rx: 140, ry: 110 }),
          group.path ? h('path', { className: 'om-star-line', d: group.path }) : null,
          h('text', { className: 'om-star-label', x: group.x, y: group.labelY, textAnchor: 'middle' },
            t('category.' + group.id) + ' · ' + group.count)
        )
      })
      const starNodes = layout.stars.map(function (star) {
        const entry = star.entry
        const percent = Math.round(star.retention * 100)
        const label = entry.title + ' · ' + t('tier.' + star.tier) + ' · ' + t('star.retentionNow') + ' ' + percent + '%'
        return h('g', {
          key: entry.id, className: 'om-star', role: 'button', tabIndex: 0,
          'data-tier': star.tier,
          'data-selected': props.selectedId === entry.id ? 'true' : 'false',
          'data-due': star.due ? 'true' : 'false',
          'aria-label': label,
          onClick: function () { props.onSelect(entry.id) },
          onKeyDown: function (event) {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              props.onSelect(entry.id)
            }
          },
        },
          h('title', null, label),
          star.due ? h('circle', { className: 'om-star-due', cx: star.x, cy: star.y, r: star.radius + 4 }) : null,
          h('circle', {
            className: 'om-star-halo', cx: star.x, cy: star.y, r: star.radius * 2.4,
            opacity: Math.max(0.03, star.retention * 0.18),
          }),
          h('circle', {
            className: 'om-star-core', cx: star.x, cy: star.y, r: star.radius,
            opacity: 0.28 + 0.72 * star.retention,
          }),
          h('circle', { className: 'om-star-ring', cx: star.x, cy: star.y, r: star.radius + 3 })
        )
      })
      const background = h('g', { 'aria-hidden': true },
        BACKGROUND_STARS.map(function (dot, index) {
          return h('circle', {
            key: index, className: 'om-star-bg', cx: dot.x.toFixed(1), cy: dot.y.toFixed(1),
            r: dot.r.toFixed(2), opacity: dot.opacity,
          })
        })
      )
      const legend = h('div', { className: 'om-star-legend', 'aria-label': t('star.legend') },
        h('span', { className: 'om-star-legend-title' }, t('star.legend')),
        TIER_IDS.map(function (id) {
          return h('span', { key: id, className: 'om-star-legend-item' },
            h('span', { className: 'om-star-legend-dot', 'data-tier': id, 'aria-hidden': true }),
            t('tier.' + id)
          )
        }),
        h('span', { className: 'om-star-legend-item' },
          h('span', { className: 'om-star-legend-due', 'aria-hidden': true }),
          t('review.due')
        )
      )
      let detail
      if (!selected) {
        detail = h(React.Fragment, null,
          h('div', { className: 'om-star-detail-kicker' }, t('star.selected')),
          h('div', { className: 'om-star-detail-body' },
            h('p', { className: 'om-star-detail-empty' }, t('star.noneSelected'))
          )
        )
      } else {
        const entry = selected.entry
        const review = entry.review || {}
        const next = entry.nextReviewAt || review.nextReviewAt
        const sourceId = entry.source && typeof entry.source.sessionId === 'string' ? entry.source.sessionId : ''
        const reviewText = selected.tier === 'permanent'
          ? t('review.never')
          : isDue(entry, nowMs)
            ? t('review.due')
            : t('review.scheduled') + ' ' + formatTime(next)
        detail = h(React.Fragment, null,
          h('div', { className: 'om-star-detail-kicker' }, t('star.selected')),
          h('div', { className: 'om-star-detail-body' },
            h('div', { className: 'om-star-detail-head' },
              h('h3', { className: 'om-star-detail-title' }, entry.title),
              h(TierBadge, { tier: selected.tier, t: t }),
              h(CategoryBadge, { category: entry.category, t: t }),
              entry.compressed === true ? h('span', { className: 'om-badge' }, t('card.compressed')) : null
            ),
            h('div', { className: 'om-star-detail-meta' },
              h('span', null, t('card.retention') + ' ' + Math.round(selected.retention * 100) + '%'),
              h('span', null, reviewText),
              h('span', null, t('card.reviews') + ' ' + (Number.isInteger(entry.reviewCount) ? entry.reviewCount : 0)),
              h('span', null, t('card.updated') + ' ' + formatTime(entry.updatedAt)),
              sourceId ? h('span', { title: sourceId }, t('card.source') + ' ' + sourceId.slice(0, 8)) : null
            ),
            entry.tags && entry.tags.length ? h('div', { className: 'om-tags' },
              entry.tags.map(tag => h('span', { key: tag, className: 'om-tag' }, tag))
            ) : null,
            h('p', { className: 'om-star-detail-content' }, entry.content),
            h('div', { className: 'om-star-detail-actions' },
              h('button', {
                type: 'button', className: 'om-btn om-btn-small',
                onClick: function () { props.onEdit(entry) },
              }, t('star.edit')),
              h('button', {
                type: 'button', className: 'om-btn om-btn-small',
                onClick: props.onOpenList,
              }, t('star.openList'))
            )
          )
        )
      }
      return h('section', { className: 'om-starmap', 'aria-label': t('star.title') },
        h('div', { className: 'om-starmap-head' },
          h('div', null,
            h('h2', { className: 'om-starmap-title' }, t('star.title')),
            h('p', { className: 'om-starmap-hint' }, t('star.hint'))
          ),
          legend
        ),
        h('div', { className: 'om-starmap-body' },
          h('div', { className: 'om-starmap-map' },
            layout.shown === 0
              ? h('div', { className: 'om-empty' },
                  h('div', { className: 'om-empty-title' }, props.hasEntries ? t('star.empty') : t('page.empty')),
                  h('div', null, props.hasEntries ? t('star.emptyHint') : t('page.emptyHint')),
                  props.hasEntries ? h('button', {
                    type: 'button', className: 'om-btn om-btn-primary',
                    style: { marginTop: '12px' },
                    onClick: props.onClearFilters,
                  }, t('page.clearFilters')) : null
                )
              : h('svg', {
                  className: 'om-star-svg', viewBox: '0 0 ' + STAR_MAP_WIDTH + ' ' + STAR_MAP_HEIGHT,
                  role: 'group', 'aria-label': t('star.title'),
                }, background, clusterNodes, starNodes),
            layout.truncated
              ? h('p', { className: 'om-star-truncated' }, t('star.truncatedHint') + ' (' + layout.shown + ' / ' + layout.total + ')')
              : null
          ),
          h('aside', {
            className: 'om-star-detail', ref: detailRef,
            'aria-live': 'polite', 'aria-label': t('star.selected'),
          }, detail)
        )
      )
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, dicts), 'organized-memory: locale')
      ctx.effect(installStyles, 'organized-memory: styles')
      const t = ctx.locale.bind(NS)

      function MemoryPage() {
        const rpc = useMemo(() => createRpc(ctx), [])
        const [data, setData] = useState(null)
        const [loading, setLoading] = useState(true)
        const [refreshing, setRefreshing] = useState(false)
        const [busy, setBusy] = useState(false)
        const [error, setError] = useState('')
        const [notice, setNotice] = useState('')
        const [query, setQuery] = useState('')
        const [category, setCategory] = useState('all')
        const [tierFilter, setTierFilter] = useState('all')
        const [sort, setSort] = useState('updated')
        const [view, setView] = useState('map')
        const [starSelectedId, setStarSelectedId] = useState('')
        const [clockMs, setClockMs] = useState(function () { return Date.now() })
        const [selected, setSelected] = useState(function () { return new Set() })
        const [editor, setEditor] = useState(null)
        const [mergeOpen, setMergeOpen] = useState(false)
        const [mergeTarget, setMergeTarget] = useState('')
        const [mergeDraft, setMergeDraft] = useState(null)
        const [deleteId, setDeleteId] = useState('')
        const [expanded, setExpanded] = useState(function () { return new Set() })
        const [stale, setStale] = useState(false)
        const revisionRef = useRef(-1)
        const disposedRef = useRef(false)
        const editorRef = useRef(null)
        const mergeRef = useRef(null)
        const lastFocusRef = useRef(null)
        const tRef = useRef(t)
        tRef.current = t

        const loadSnapshot = useCallback(function (manual) {
          if (manual) setRefreshing(true)
          return rpc('snapshot').then(function (value) {
            if (disposedRef.current) return
            const snapshot = value !== null && typeof value === 'object' && Array.isArray(value.entries)
              ? value
              : { entries: [], stats: {} }
            revisionRef.current = snapshot.stats && typeof snapshot.stats.revision === 'number'
              ? snapshot.stats.revision
              : -1
            setData(snapshot)
            setError('')
            setStale(false)
            setStarSelectedId(function (previous) {
              return previous && snapshot.entries.some(function (entry) { return entry.id === previous })
                ? previous
                : ''
            })
            setSelected(function (previous) {
              const ids = new Set(snapshot.entries.map(function (entry) { return entry.id }))
              let changed = false
              const next = new Set()
              previous.forEach(function (id) {
                if (ids.has(id)) next.add(id)
                else changed = true
              })
              return changed ? next : previous
            })
          }).catch(function (err) {
            if (!disposedRef.current) setError(localizedError(err, tRef.current))
          }).then(function () {
            if (!disposedRef.current) {
              setLoading(false)
              if (manual) setRefreshing(false)
            }
          })
        }, [rpc])

        useEffect(function () {
          disposedRef.current = false
          loadSnapshot(false)
          function checkVersion() {
            if (disposedRef.current || (typeof document !== 'undefined' && document.hidden)) return
            rpc('version').then(function (version) {
              if (disposedRef.current) return
              setStale(false)
              if (version && version.revision !== revisionRef.current) loadSnapshot(false)
            }).catch(function () {
              if (!disposedRef.current) setStale(true)
            })
          }
          const timer = setInterval(checkVersion, 4000)
          const onVisibility = function () {
            if (typeof document !== 'undefined' && !document.hidden) checkVersion()
          }
          if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            document.addEventListener('visibilitychange', onVisibility)
          }
          return function () {
            disposedRef.current = true
            clearInterval(timer)
            if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
              document.removeEventListener('visibilitychange', onVisibility)
            }
          }
        }, [loadSnapshot, rpc])

        useEffect(function () {
          if (mergeOpen && selected.size < 2) {
            setMergeOpen(false)
            setMergeDraft(null)
          }
        }, [mergeOpen, selected])

        useEffect(function () {
          if (!notice) return undefined
          const timer = setTimeout(function () { setNotice('') }, 4000)
          return function () { clearTimeout(timer) }
        }, [notice])

        useEffect(function () {
          setClockMs(Date.now())
        }, [data, view])

        useEffect(function () {
          if (view !== 'map') return undefined
          const timer = setInterval(function () { setClockMs(Date.now()) }, 30000)
          return function () { clearInterval(timer) }
        }, [view])

        const editorKey = editor ? (editor.id || 'new') : ''
        useEffect(function () {
          if (editorKey && editorRef.current && typeof editorRef.current.scrollIntoView === 'function') {
            editorRef.current.scrollIntoView({ block: 'nearest' })
          }
        }, [editorKey])

        useEffect(function () {
          if (mergeOpen && mergeRef.current && typeof mergeRef.current.scrollIntoView === 'function') {
            mergeRef.current.scrollIntoView({ block: 'nearest' })
          }
        }, [mergeOpen])

        const entries = data && Array.isArray(data.entries) ? data.entries : []
        const visible = useMemo(function () {
          return filterEntries(entries, { query: query, category: category, tier: tierFilter, sort: sort })
        }, [entries, query, category, tierFilter, sort])
        const counts = useMemo(function () {
          const result = { all: entries.length }
          CATEGORY_IDS.forEach(function (id) { result[id] = 0 })
          entries.forEach(function (entry) { result[entry.category] = (result[entry.category] || 0) + 1 })
          return result
        }, [entries])
        const tierCounts = useMemo(function () {
          const result = { all: entries.length }
          TIER_IDS.forEach(function (id) { result[id] = 0 })
          entries.forEach(function (entry) {
            const tier = tierOf(entry)
            result[tier] = (result[tier] || 0) + 1
          })
          return result
        }, [entries])
        const selectedEntries = useMemo(function () {
          return entries.filter(function (entry) { return selected.has(entry.id) })
        }, [entries, selected])


        function rememberFocus() {
          try {
            lastFocusRef.current = typeof document !== 'undefined' ? document.activeElement : null
          } catch {}
        }

        function restoreFocus() {
          const element = lastFocusRef.current
          lastFocusRef.current = null
          if (element && typeof element.focus === 'function') {
            setTimeout(function () { try { element.focus() } catch {} }, 0)
          }
        }

        function closeEditor() {
          setEditor(null)
          restoreFocus()
        }

        function closeMerge() {
          setMergeOpen(false)
          setMergeDraft(null)
          restoreFocus()
        }

        function openCreate() {
          rememberFocus()
          setEditor({
            id: undefined,
            category: category === 'all' ? 'other' : category,
            title: '', content: '', tags: '', tier: 'longterm',
          })
          setMergeOpen(false)
          setMergeDraft(null)
          setDeleteId('')
          setError('')
        }

        function openEdit(entry) {
          rememberFocus()
          setEditor({
            id: entry.id, category: entry.category, title: entry.title, content: entry.content,
            tags: (entry.tags || []).join(', '), tier: tierOf(entry),
            updatedAt: entry.updatedAt,
          })
          setDeleteId('')
          setMergeOpen(false)
          setMergeDraft(null)
          setError('')
        }

        function toggleSelected(id) {
          if (mergeOpen) return
          setSelected(function (previous) {
            const next = new Set(previous)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
          })
        }

        function toggleExpanded(id) {
          setExpanded(function (previous) {
            const next = new Set(previous)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
          })
        }

        function clearSelection() {
          setSelected(new Set())
          setMergeOpen(false)
          setMergeDraft(null)
        }

        function clearFilters() {
          setQuery('')
          setCategory('all')
          setTierFilter('all')
        }

        function openMerge() {
          if (selected.size < 2) return
          const chosen = visible.find(function (entry) { return selected.has(entry.id) })
            || entries.find(function (entry) { return selected.has(entry.id) })
          if (!chosen) return
          rememberFocus()
          setMergeTarget(chosen.id)
          setMergeDraft(mergeDefaults(chosen, selectedEntries))
          setMergeOpen(true)
          setDeleteId('')
          setError('')
        }

        function pickMergeTarget(id) {
          const target = entries.find(function (entry) { return entry.id === id })
          if (!target) return
          setMergeTarget(id)
          setMergeDraft(mergeDefaults(target, selectedEntries))
        }

        async function saveEditor() {
          if (!editor || busy) return
          const title = editor.title.trim()
          const content = editor.content.trim()
          if (!editor.category || !title || !content) {
            setError(t('editor.required'))
            return
          }
          const tags = parseTags(editor.tags)
          if (tags.length > 8 || tags.some(tag => tag.length > 32)) {
            setError(t('editor.tagsLimit'))
            return
          }
          const payload = {
            category: editor.category, title: title, content: content,
            tags: tags, tier: editor.tier || 'longterm',
          }
          if (editor.id) {
            payload.id = editor.id
            if (typeof editor.updatedAt === 'string') payload.expectedUpdatedAt = editor.updatedAt
          }
          setBusy(true)
          setError('')
          try {
            const value = await rpc('save', payload)
            await loadSnapshot(false)
            if (disposedRef.current) return
            setEditor(null)
            let message = t('notice.saved')
            if (!editor.id && value && value.created === false) message = t('notice.updatedExisting')
            const savedEntry = value && value.entry ? value.entry : null
            if (savedEntry
              && filterEntries([savedEntry], { query: query, category: category, tier: tierFilter, sort: sort }).length === 0) {
              message += t('notice.hiddenSuffix')
            }
            if (value && value.compressed > 0) {
              message += ' (' + t('notice.compressedLabel') + ': ' + value.compressed + ')'
            }
            if (value && value.tidyMerged > 0) {
              message += ' (' + t('notice.mergedLabel') + ': ' + value.tidyMerged + ')'
            }
            setNotice(message)
          } catch (err) {
            if (!disposedRef.current) {
              setError(localizedError(err, tRef.current))
              if (err && err.code === 'CONFLICT') loadSnapshot(false)
            }
          } finally {
            if (!disposedRef.current) setBusy(false)
          }
        }

        async function runTidy() {
          if (busy || refreshing) return
          setBusy(true)
          setError('')
          try {
            const value = await rpc('tidy')
            await loadSnapshot(false)
            if (disposedRef.current) return
            const merged = value && value.merged ? value.merged : 0
            const compressed = value && value.compressed ? value.compressed : 0
            const forgotten = value && value.forgotten ? value.forgotten : 0
            const demoted = value && value.demoted ? value.demoted : 0
            if (merged === 0 && compressed === 0 && forgotten === 0 && demoted === 0) {
              setNotice(t('notice.tidyNone'))
            } else {
              let message = t('notice.tidied') + ' ' + t('notice.mergedLabel') + ': ' + merged
                + '; ' + t('notice.compressedLabel') + ': ' + compressed
              if (forgotten > 0) message += '; ' + t('notice.forgottenLabel') + ': ' + forgotten
              if (demoted > 0) message += '; ' + t('notice.demotedLabel') + ': ' + demoted
              setNotice(message)
            }
          } catch (err) {
            if (!disposedRef.current) setError(localizedError(err, tRef.current))
          } finally {
            if (!disposedRef.current) setBusy(false)
          }
        }

        async function confirmDelete(id) {
          if (busy) return
          setBusy(true)
          setError('')
          try {
            await rpc('delete', { id: id })
            await loadSnapshot(false)
            if (disposedRef.current) return
            setDeleteId('')
            setSelected(function (previous) {
              if (!previous.has(id)) return previous
              const next = new Set(previous)
              next.delete(id)
              return next
            })
            setEditor(function (previous) { return previous && previous.id === id ? null : previous })
            setNotice(t('notice.deleted'))
          } catch (err) {
            if (!disposedRef.current) {
              setError(localizedError(err, tRef.current))
              if (err && err.code === 'NOT_FOUND') {
                setDeleteId('')
                loadSnapshot(false)
              }
            }
          } finally {
            if (!disposedRef.current) setBusy(false)
          }
        }

        async function confirmMerge() {
          if (!mergeTarget || busy) return
          if (!selected.has(mergeTarget)) {
            setError(t('merge.targetInvalid'))
            return
          }
          if (!mergeDraft) return
          const title = mergeDraft.title.trim()
          const content = mergeDraft.content.trim()
          if (!title || !content) {
            setError(t('merge.required'))
            return
          }
          const tags = parseTags(mergeDraft.tags)
          if (tags.length > 8 || tags.some(tag => tag.length > 32)) {
            setError(t('editor.tagsLimit'))
            return
          }
          const mergeIds = Array.from(selected).filter(function (id) { return id !== mergeTarget })
          if (mergeIds.length === 0) {
            setError(t('select.hint'))
            return
          }
          setBusy(true)
          setError('')
          try {
            await rpc('merge', {
              id: mergeTarget, mergeIds: mergeIds,
              title: title, content: content, tags: tags,
              category: mergeDraft.category, tier: mergeDraft.tier || 'longterm',
              expectedUpdatedAt: mergeDraft.updatedAt,
            })
            await loadSnapshot(false)
            if (disposedRef.current) return
            setMergeOpen(false)
            setMergeDraft(null)
            setSelected(new Set())
            setEditor(null)
            setNotice(t('notice.merged'))
            restoreFocus()
          } catch (err) {
            if (!disposedRef.current) {
              setError(localizedError(err, tRef.current))
              if (err && (err.code === 'NOT_FOUND' || err.code === 'CONFLICT')) loadSnapshot(false)
            }
          } finally {
            if (!disposedRef.current) setBusy(false)
          }
        }

        const header = h('div', { className: 'om-head' },
          h('div', null,
            h('h1', { className: 'om-title' }, t('page.title')),
            h('p', { className: 'om-sub' }, t('page.subtitle'))
          ),
          h('div', { className: 'om-head-side' },
            h('span', { className: 'om-count' }, t('page.entries') + ' ' + entries.length),
            h('button', {
              type: 'button', className: 'om-btn', disabled: refreshing || busy,
              onClick: function () { if (!refreshing && !busy) loadSnapshot(true) },
            }, t('page.refresh')),
            h('button', {
              type: 'button', className: 'om-btn', disabled: busy || refreshing || loading,
              onClick: runTidy,
            }, t('page.tidy')),
            h('button', {
              type: 'button', className: 'om-btn om-btn-primary', disabled: busy || loading,
              onClick: openCreate,
            }, t('page.add'))
          )
        )

        const errorBanner = error ? h('div', { className: 'om-banner om-banner-error', role: 'alert' },
          h('span', null, error),
          h('button', { type: 'button', className: 'om-linkbtn', onClick: function () { setError('') } }, t('page.dismiss'))
        ) : null

        const noticeBanner = notice ? h('div', { className: 'om-banner om-banner-ok', role: 'status' }, notice) : null

        const staleBanner = stale && data ? h('div', { className: 'om-banner om-banner-error', role: 'status' },
          h('span', null, t('page.stale')),
          h('button', {
            type: 'button', className: 'om-linkbtn', disabled: refreshing || busy,
            onClick: function () { if (!refreshing && !busy) loadSnapshot(true) },
          }, t('page.retry'))
        ) : null

        const editorPanel = editor ? h('div', { ref: editorRef },
          h(EditorForm, {
            editor: editor, t: t, busy: busy, onChange: setEditor, onSave: saveEditor,
            onCancel: closeEditor,
          })
        ) : null

        const mergePanel = mergeOpen && selectedEntries.length >= 2 && mergeDraft ? h('div', { ref: mergeRef },
          h(MergePanel, {
            entries: selectedEntries, target: mergeTarget, draft: mergeDraft, t: t, busy: busy,
            targetValid: selected.has(mergeTarget), onPickTarget: pickMergeTarget,
            onDraftChange: setMergeDraft, onConfirm: confirmMerge, onCancel: closeMerge,
          })
        ) : null

        const toolbar = h('div', { className: 'om-toolbar' },
          h('div', { className: 'om-searchwrap' },
            h('input', {
              type: 'search', className: 'om-search', value: query,
              placeholder: t('page.searchPlaceholder'), 'aria-label': t('page.search'),
              onChange: function (event) { setQuery(event.target.value) },
            })
          ),
          h('select', {
            className: 'om-select', value: tierFilter, 'aria-label': t('page.filterTier'), title: t('page.filterTier'),
            onChange: function (event) { setTierFilter(event.target.value) },
          },
            h('option', { value: 'all' }, t('page.allTiers')),
            TIER_IDS.map(function (id) {
              return h('option', { key: id, value: id }, t('tier.' + id) + ' (' + (tierCounts[id] || 0) + ')')
            })
          ),
          h('select', {
            className: 'om-select', value: sort, 'aria-label': t('page.sort'), title: t('page.sort'),
            onChange: function (event) { setSort(event.target.value) },
          },
            h('option', { value: 'updated' }, t('page.sortUpdated')),
            h('option', { value: 'importance' }, t('page.sortImportance'))
          ),
          h('div', { className: 'om-viewtoggle', role: 'group', 'aria-label': t('page.view') },
            h('button', {
              type: 'button', 'aria-pressed': view === 'list' ? 'true' : 'false',
              onClick: function () { setView('list') },
            }, t('page.viewList')),
            h('button', {
              type: 'button', 'aria-pressed': view === 'map' ? 'true' : 'false',
              onClick: function () { setView('map') },
            }, t('page.viewMap'))
          )
        )

        const chips = h('div', { className: 'om-chips', role: 'group', 'aria-label': t('page.filter') },
          h('button', {
            type: 'button', className: 'om-chip', 'aria-pressed': category === 'all' ? 'true' : 'false',
            onClick: function () { setCategory('all') },
          },
            t('page.all'), h('span', { className: 'om-chip-n' }, String(entries.length))
          ),
          CATEGORY_IDS.map(function (id) {
            return h('button', {
              key: id, type: 'button', className: 'om-chip',
              'aria-pressed': category === id ? 'true' : 'false',
              onClick: function () { setCategory(id) },
            },
              t('category.' + id), h('span', { className: 'om-chip-n' }, String(counts[id] || 0))
            )
          })
        )

        const list = h('div', { className: 'om-list' },
          visible.length === 0
            ? h('div', { className: 'om-empty' },
                entries.length === 0
                  ? h(React.Fragment, null,
                      h('div', { className: 'om-empty-title' }, t('page.empty')),
                      h('div', null, t('page.emptyHint'))
                    )
                  : h(React.Fragment, null,
                      h('div', { className: 'om-empty-title' }, t('page.noMatch')),
                      h('div', null, t('page.noMatchHint')),
                      h('button', {
                        type: 'button', className: 'om-btn om-btn-primary',
                        style: { marginTop: '12px' },
                        onClick: clearFilters,
                      }, t('page.clearFilters'))
                    )
              )
            : visible.map(function (entry) {
                return h(EntryCard, {
                  key: entry.id, entry: entry, t: t, busy: busy, locked: mergeOpen,
                  selected: selected.has(entry.id), expanded: expanded.has(entry.id),
                  deleting: deleteId === entry.id, nowMs: clockMs,
                  onToggleSelected: toggleSelected, onToggleExpanded: toggleExpanded,
                  onEdit: openEdit,
                  onAskDelete: function (id) { setDeleteId(id); setError('') },
                  onConfirmDelete: confirmDelete,
                  onCancelDelete: function () { setDeleteId('') },
                })
              })
        )

        const starMap = h(StarMap, {
          entries: visible, t: t, nowMs: clockMs, selectedId: starSelectedId,
          hasEntries: entries.length > 0,
          onSelect: function (id) { setStarSelectedId(id) },
          onEdit: openEdit,
          onOpenList: function () { setView('list') },
          onClearFilters: clearFilters,
        })

        const selbar = selected.size > 0 && view === 'list' ? h('div', {
          className: 'om-selbar', role: 'region', 'aria-label': t('select.count'), 'aria-live': 'polite',
        },
          h('span', null, t('select.count') + ' ' + selected.size),
          selected.size < 2 ? h('span', { className: 'om-hint' }, t('select.hint')) : null,
          selected.size >= 2 ? h('button', {
            type: 'button', className: 'om-btn om-btn-primary om-btn-small', disabled: busy || mergeOpen,
            onClick: openMerge,
          }, t('select.merge')) : null,
          h('button', {
            type: 'button', className: 'om-btn om-btn-small', disabled: busy,
            onClick: clearSelection,
          }, t('select.clear'))
        ) : null

        return h('div', {
          className: 'om-page',
          onKeyDown: function (event) {
            if (event.key !== 'Escape' || editor) return
            if (mergeOpen) {
              event.stopPropagation()
              closeMerge()
            } else if (deleteId) {
              event.stopPropagation()
              setDeleteId('')
            }
          },
        },
          header, errorBanner, staleBanner, noticeBanner, editorPanel, mergePanel,
          loading && !data
            ? h('div', { className: 'om-loading' }, t('page.loading'))
            : !data
              ? h('div', { className: 'om-empty' },
                  h('div', { className: 'om-empty-title' }, t('page.loadError')),
                  h('div', null, t('page.loadErrorHint')),
                  h('button', {
                    type: 'button', className: 'om-btn om-btn-primary',
                    style: { marginTop: '12px' },
                    onClick: function () { setLoading(true); if (!refreshing && !busy) loadSnapshot(true) },
                  }, t('page.retry'))
                )
              : h(React.Fragment, null, toolbar, chips, view === 'map' ? starMap : list, h('div', { className: 'om-note' }, t('page.note'))),
          selbar
        )
      }

      function BundleConfigCard() {
        function open() {
          try {
            const layout = serviceOf(ctx, 'layout')
            if (layout && typeof layout.selectPanel === 'function') layout.selectPanel('organized-memory')
          } catch {}
        }
        return h('div', { className: 'om-bundle-card' },
          h('p', null, t('bundle.hint')),
          h('div', null,
            h('button', { type: 'button', className: 'om-btn om-btn-primary', onClick: open }, t('bundle.open'))
          )
        )
      }

      ctx.slots.inject('sidebar.panellist', function () {
        return ctx.slots.register({
          name: 'sidebar.panellist', id: 'organized-memory', order: 25,
          label: function () { return t('nav.label') },
        }, MemoryNavIcon)
      })
      ctx.slots.inject('main', function () {
        return ctx.slots.register({ name: 'main', key: 'organized-memory' }, MemoryPage)
      })
      ctx.slots.inject('plugins.bundle.config', function () {
        return ctx.slots.register({ name: 'plugins.bundle.config', key: '@local/dsh-organized-memory' }, BundleConfigCard)
      })
    }

    return {
      inject: ['slots', 'locale'],
      apply,
      __test: {
        parseTags, filterEntries, formatTime, createRpc, mergeDefaults, localizedError, dicts,
        tierOf, retentionNow, isDue, buildStarMap,
      },
    }
  },
})
