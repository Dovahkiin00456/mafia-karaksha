import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import type { GamePhase } from '../types/game';
import { HERO_ALLEY_IMAGE } from '../data/roles';

interface AtmosphereProps {
  phase: GamePhase | 'home';
  round: number;
}

export const Atmosphere: React.FC<AtmosphereProps> = ({ phase, round }) => {
  const isDay = phase === 'morning' || phase === 'day_discussion' || phase === 'day_voting' || phase === 'vote_result';
  const prevIsDayRef = useRef<boolean | null>(null);
  const [transitionBanner, setTransitionBanner] = useState<'night_to_day' | 'day_to_night' | null>(null);

  useEffect(() => {
    if (phase === 'home' || phase === 'lobby' || phase === 'game_over') {
      prevIsDayRef.current = null;
      setTransitionBanner(null);
      return;
    }
    if (prevIsDayRef.current !== null && prevIsDayRef.current !== isDay) {
      setTransitionBanner(isDay ? 'night_to_day' : 'day_to_night');
      const t = setTimeout(() => setTransitionBanner(null), 2200);
      prevIsDayRef.current = isDay;
      return () => clearTimeout(t);
    }
    prevIsDayRef.current = isDay;
  }, [isDay, phase]);

  return (
    <>
      {/* Fixed atmospheric backdrop */}
      <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden">
        <img
          src={HERO_ALLEY_IMAGE}
          alt=""
          referrerPolicy="no-referrer"
          className={`w-full h-full object-cover transition-opacity duration-1000 ${
            isDay ? 'opacity-15 saturate-75 brightness-110' : 'opacity-20 saturate-50 brightness-75'
          }`}
        />

        {/* Day / Night ambient wash */}
        <div
          className="absolute inset-0 transition-opacity duration-1000"
          style={{
            background: isDay
              ? 'radial-gradient(ellipse at 50% 0%, rgba(201, 168, 106, 0.16) 0%, rgba(16, 13, 12, 0.92) 65%, #09080A 100%)'
              : 'radial-gradient(ellipse at 50% 0%, rgba(139, 30, 43, 0.14) 0%, rgba(8, 8, 11, 0.94) 60%, #050507 100%)',
          }}
        />

        {/* Subtle drifting smoke clouds (GPU transform/opacity only) */}
        <div
          className="animate-smoke-a absolute -top-24 -right-24 w-[480px] h-[480px] rounded-full blur-3xl"
          style={{
            background: isDay
              ? 'radial-gradient(circle, rgba(201,168,106,0.14) 0%, transparent 70%)'
              : 'radial-gradient(circle, rgba(160,155,148,0.12) 0%, transparent 70%)',
          }}
        />
        <div
          className="animate-smoke-b absolute -bottom-24 -left-24 w-[520px] h-[520px] rounded-full blur-3xl"
          style={{
            background: isDay
              ? 'radial-gradient(circle, rgba(139,30,43,0.08) 0%, transparent 70%)'
              : 'radial-gradient(circle, rgba(139,30,43,0.16) 0%, transparent 70%)',
          }}
        />

        {/* Noir film vignette */}
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at center, transparent 45%, rgba(4,4,6,0.75) 100%)',
          }}
        />
      </div>

      {/* Cinematic Night <-> Day Transition Overlay */}
      <AnimatePresence>
        {transitionBanner && (
          <motion.div
            key={`${transitionBanner}-${round}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.45 }}
            className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center bg-black/80 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 1.03 }}
              transition={{ duration: 0.35 }}
              className="text-center px-8 py-7 border border-[#C9A86A]/35 bg-[#0D0C10]/95 rounded-2xl max-w-sm mx-4"
            >
              <p className="text-xs tracking-wide text-[#C9A86A] mb-2 font-mono-num">
                الجولة {round}
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-bold text-[#F5EFE4] mb-2">
                {transitionBanner === 'night_to_day'
                  ? 'طلع الصبح على الكراكشة'
                  : 'خيّم الليل على الكراكشة'}
              </h2>
              <p className="text-sm text-[#B7B0A4]">
                {transitionBanner === 'night_to_day'
                  ? 'الكل يصحى ونشوف شصار بالظلام...'
                  : 'سدوا البيبان.. أصحاب الليل راح يتحركون.'}
              </p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
