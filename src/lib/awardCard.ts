// The award card shown at the end of a game (scored or practice).

import { escapeHtml as esc } from './html';
import { isDubiousAward } from './pepper-awards';

export function generateAwardCardHTML(award: {
  id: string;
  name: string;
  description: string;
  technicalDefinition: string;
  type: string;
  scope: string;
  icon: string;
  winner: string;
  statDetails?: string;
}) {
  // Dubious (tongue-in-cheek) awards get amber cards. Classification is owned by
  // `isDubiousAward` in pepper-awards.ts — the single source of truth (no parallel id list here).
  const isDubious = isDubiousAward(award.id);

  const cardStyle = isDubious ? {
    headerBg: 'bg-amber-600',
    bodyBg: 'bg-amber-50',
    borderColor: 'border-amber-200',
    iconBg: 'bg-amber-500'
  } : award.type === 'player' ? {
    headerBg: 'bg-purple-600',
    bodyBg: 'bg-purple-50',
    borderColor: 'border-purple-200',
    iconBg: 'bg-purple-500'
  } : {
    headerBg: 'bg-blue-600',
    bodyBg: 'bg-blue-50',
    borderColor: 'border-blue-200',
    iconBg: 'bg-blue-500'
  };

  // Map icon names to emoji
  const iconMap: Record<string, string> = {
    'shield': '🛡️',
    'check-circle': '✅',
    'trophy': '🏆',
    'trending-up': '📈',
    'clock': '⏱️',
    'crown': '👑',
    'sceptre': '🪄',
    'chili-hot': '🌶️',
    'hand-grabbing': '🫴',
    'thumbs-down': '👎',
    'hand': '✋',
    'shield-check': '🛡️',
    'zap': '⚡',
    'star': '⭐',
    'heart': '❤️',
    'alert-triangle': '⚠️',
    'target': '🎯',
    'award': '🏅',
    'medal': '🥇',
    'flame': '🔥',
    'spade': '♠️',
    'thumbs-up': '👍',
    'music': '🎵',
    'dice': '🎲',
    'dice-5': '🎲',
    'meh': '😐',
    'frown': '😔',
    'smile': '😊',
    'moon': '🌙',
    'sun': '☀️',
    'scale': '⚖️',
    'clock-rewind': '⏪',
    'honey-pot': '🍯',
    'boxing-glove': '🥊',
    'megaphone': '📣',
    'skunk': '🦨',
    'poop': '💩',
    'steamroller': '🚜',
    'gem': '💎',
    'flower': '🌼',
    'ice': '🧊',
    'broken-heart': '💔',
    'chair': '🪑',
    'footprints': '👣',
    'ban': '🚫'
  };

  const iconEmoji = iconMap[award.icon] || '🏆'; // Default to trophy if icon not found

  // Badge text based on scope
  const badgeText = award.scope === 'game' ? 'Game Award' : 'Series Award';

  return `
    <div class="award-card rounded-lg overflow-hidden shadow-md border ${cardStyle.borderColor} transition-transform hover:shadow-lg max-w-md flex flex-col h-full">
      <div class="${cardStyle.headerBg} px-4 py-3 text-white relative">
        <div class="flex justify-between items-center">
          <h3 class="text-xl font-bold">${award.name}</h3>
          <span class="text-xs px-2 py-1 bg-pure-white/20 rounded-full">${badgeText}</span>
        </div>
        <p class="text-white/90 text-sm mt-1 text-left">${award.description}</p>
      </div>

      <div class="${cardStyle.bodyBg} p-4 flex-1">
        <div class="flex mb-3">
          <div class="${cardStyle.iconBg} h-10 w-10 rounded-full flex items-center justify-center text-white shrink-0">
            ${iconEmoji}
          </div>

          ${award.winner ? `
            <div class="ml-3">
              <p class="text-gray-500 text-sm">Awarded to</p>
              <p class="font-semibold text-gray-900">${esc(award.winner)}</p>
            </div>
          ` : ''}
        </div>

        <p class="text-xs text-gray-600 mt-2 text-left">
          <span class="font-medium text-gray-700">Criteria:</span> ${award.technicalDefinition}
        </p>

        ${award.statDetails ? `
          <p class="text-xs text-gray-500 mt-2 text-left">
            ${esc(award.statDetails)}
          </p>
        ` : ''}
      </div>
    </div>
  `;
}
