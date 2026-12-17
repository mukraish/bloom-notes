//! Garden personas: what kind of notes this garden holds. The persona shapes
//! how the Gardener organizes seeds, which plots it plants, and what a
//! harvest reports. Business is the focus today; Life is sketched in so it
//! can be filled out later without touching the Gardener itself.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Persona {
    #[default]
    Business,
    Life,
}

pub struct PersonaGuide {
    /// Added to the Gardener's system prompt.
    pub guidance: &'static str,
    /// Plots the Gardener may plant new beds in.
    pub plots: &'static [&'static str],
    /// Section headings a harvest should use.
    pub harvest_sections: &'static [&'static str],
    /// What a harvest is called in prompts.
    pub harvest_voice: &'static str,
}

impl Persona {
    pub fn guide(self) -> PersonaGuide {
        match self {
            Persona::Business => PersonaGuide {
                guidance: "This is a work garden for someone in a professional role. Seeds are meeting notes, 1:1s, \
                    project updates, decisions, ideas and to-dos. Organize by the person (for 1:1s), the recurring \
                    meeting, the project or initiative, or the topic. Action items are commitments made by the author \
                    or asked of them, with owners and dates where stated. Markers should name projects, teams, systems \
                    or themes (e.g. hiring, roadmap, incident, budget), not feelings.",
                plots: &["projects", "topics", "people", "ideas"],
                harvest_sections: &["Highlights", "Decisions", "Open questions", "People", "Themes"],
                harvest_voice: "a crisp weekly work summary a manager could skim in a minute",
            },
            Persona::Life => PersonaGuide {
                guidance: "This is a personal life garden. Seeds are journal entries, workouts, meals, health notes, \
                    events, plans with friends and family, and ideas. Organize by area of life: journal, fitness, \
                    food, health, events, people, home, learning. Action items are personal intentions. Markers should \
                    name activities, moods, places or people. Be warm and never judgmental.",
                plots: &["journal", "fitness", "food", "health", "events", "people", "home", "learning", "ideas"],
                harvest_sections: &["Highlights", "Moods and energy", "Movement", "Food", "People", "Intentions"],
                harvest_voice: "a gentle weekly reflection on how life has been going",
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_persona_is_complete() {
        for p in [Persona::Business, Persona::Life] {
            let g = p.guide();
            assert!(!g.guidance.is_empty() && !g.plots.is_empty() && !g.harvest_sections.is_empty());
        }
        assert_eq!(serde_json::to_string(&Persona::Business).unwrap(), "\"business\"");
    }
}
