//! FSRS-5 memory model (Free Spaced Repetition Scheduler), implemented from
//! the published formulas with the default weights.
//!
//! A card's memory is described by *stability* `S` (days until recall
//! probability drops to 90 %), *difficulty* `D` (1–10) and
//! *retrievability* `R` (recall probability right now).

use serde::{Deserialize, Serialize};

/// Published FSRS-5 default weights.
pub const WEIGHTS: [f64; 19] = [
    0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925,
    1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
];

const DECAY: f64 = -0.5;
const FACTOR: f64 = 19.0 / 81.0;
/// Longest interval the scheduler hands out (100 years).
pub const MAX_INTERVAL_DAYS: u32 = 36_500;
const MIN_STABILITY: f64 = 0.01;

/// The four answer buttons.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Rating {
    /// Forgot it.
    Again,
    /// Recalled with serious effort.
    Hard,
    /// Recalled.
    Good,
    /// Recalled instantly.
    Easy,
}

impl Rating {
    /// FSRS grade 1–4.
    pub fn grade(self) -> f64 {
        match self {
            Rating::Again => 1.0,
            Rating::Hard => 2.0,
            Rating::Good => 3.0,
            Rating::Easy => 4.0,
        }
    }
}

/// Stability and difficulty of a reviewed card.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Memory {
    /// Days until retrievability reaches 90 %.
    pub stability: f64,
    /// 1 (easy) to 10 (hard).
    pub difficulty: f64,
}

/// Recall probability `elapsed_days` after a review.
pub fn retrievability(elapsed_days: f64, stability: f64) -> f64 {
    (1.0 + FACTOR * elapsed_days.max(0.0) / stability.max(MIN_STABILITY)).powf(DECAY)
}

/// Whole days until retrievability falls to `retention` (at least 1).
pub fn interval_days(stability: f64, retention: f64) -> u32 {
    let days = stability / FACTOR * (retention.powf(1.0 / DECAY) - 1.0);
    days.round().clamp(1.0, f64::from(MAX_INTERVAL_DAYS)) as u32
}

fn initial_difficulty(grade: f64) -> f64 {
    WEIGHTS[4] - (WEIGHTS[5] * (grade - 1.0)).exp() + 1.0
}

/// Memory state after the very first rating of a card.
pub fn initial(rating: Rating) -> Memory {
    let grade = rating.grade();
    Memory {
        stability: WEIGHTS[grade as usize - 1].max(MIN_STABILITY),
        difficulty: initial_difficulty(grade).clamp(1.0, 10.0),
    }
}

fn next_difficulty(difficulty: f64, rating: Rating) -> f64 {
    let delta = -WEIGHTS[6] * (rating.grade() - 3.0);
    let damped = difficulty + delta * (10.0 - difficulty) / 9.0;
    let reverted = WEIGHTS[7] * initial_difficulty(4.0) + (1.0 - WEIGHTS[7]) * damped;
    reverted.clamp(1.0, 10.0)
}

/// Memory state after a rating given `elapsed_days` since the last one.
/// Reviews on the same study day use the short-term formula.
pub fn next(memory: Memory, rating: Rating, elapsed_days: u32) -> Memory {
    let Memory {
        stability: s,
        difficulty: d,
    } = memory;
    let grade = rating.grade();
    let stability = if elapsed_days == 0 {
        s * (WEIGHTS[17] * (grade - 3.0 + WEIGHTS[18])).exp()
    } else {
        let r = retrievability(f64::from(elapsed_days), s);
        if rating == Rating::Again {
            let forgot = WEIGHTS[11]
                * d.powf(-WEIGHTS[12])
                * ((s + 1.0).powf(WEIGHTS[13]) - 1.0)
                * (WEIGHTS[14] * (1.0 - r)).exp();
            // The cap of the reference implementation (py-fsrs 5.0).
            forgot.min(s / (WEIGHTS[17] * WEIGHTS[18]).exp())
        } else {
            let hard_penalty = if rating == Rating::Hard {
                WEIGHTS[15]
            } else {
                1.0
            };
            let easy_bonus = if rating == Rating::Easy {
                WEIGHTS[16]
            } else {
                1.0
            };
            s * (1.0
                + WEIGHTS[8].exp()
                    * (11.0 - d)
                    * s.powf(-WEIGHTS[9])
                    * ((WEIGHTS[10] * (1.0 - r)).exp() - 1.0)
                    * hard_penalty
                    * easy_bonus)
        }
    };
    Memory {
        stability: stability.clamp(MIN_STABILITY, f64::from(MAX_INTERVAL_DAYS)),
        difficulty: next_difficulty(d, rating),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: [Rating; 4] = [Rating::Again, Rating::Hard, Rating::Good, Rating::Easy];

    #[test]
    fn known_values() {
        // R(S, S) = 0.9 by construction, so the 90 % interval equals S.
        assert!((retrievability(10.0, 10.0) - 0.9).abs() < 1e-9);
        assert_eq!(interval_days(10.0, 0.9), 10);
        assert_eq!(interval_days(100.0, 0.9), 100);
        // S0(Good) = w2, D0(Good) = w4 - e^(2*w5) + 1 = 5.2824...
        let m = initial(Rating::Good);
        assert_eq!(m.stability, 3.173);
        assert!((m.difficulty - (7.1949 - (1.069f64).exp() + 1.0)).abs() < 1e-9);
        assert!((initial(Rating::Again).difficulty - 7.1949).abs() < 1e-9);
        // Same day Good: S * e^(w17 * w18).
        let again = next(m, Rating::Good, 0);
        assert!((again.stability - 3.173 * (0.51655f64 * 0.6621).exp()).abs() < 1e-9);
    }

    #[test]
    fn retention_changes_interval() {
        assert!(interval_days(20.0, 0.97) < interval_days(20.0, 0.9));
        assert!(interval_days(20.0, 0.80) > interval_days(20.0, 0.9));
        assert_eq!(interval_days(0.01, 0.97), 1);
    }

    #[test]
    fn better_ratings_give_longer_stability() {
        let m = initial(Rating::Good);
        for days in [1, 3, 30, 300] {
            let [a, h, g, e] = ALL.map(|r| next(m, r, days).stability);
            assert!(a < h && h < g && g < e, "{a} {h} {g} {e}");
            assert!(a <= m.stability);
            assert!(h >= m.stability);
        }
    }

    #[test]
    fn repeated_good_grows_intervals() {
        let mut m = initial(Rating::Good);
        let mut last = interval_days(m.stability, 0.9);
        for _ in 0..8 {
            m = next(m, Rating::Good, last);
            let now = interval_days(m.stability, 0.9);
            assert!(now > last);
            last = now;
        }
    }

    #[test]
    fn difficulty_stays_in_bounds() {
        for rating in ALL {
            let mut m = initial(rating);
            for i in 0..200 {
                m = next(m, rating, i % 5);
                assert!((1.0..=10.0).contains(&m.difficulty));
                assert!(m.stability.is_finite() && m.stability > 0.0);
            }
        }
    }
}
