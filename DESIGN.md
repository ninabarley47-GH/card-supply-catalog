# Card Supply Catalog

## User Experience & Design Guide

This document defines the visual and interaction principles for Card Supply Catalog. Functional behavior is defined in SPEC.md, and implementation details are defined in ARCHITECTURE.md.

**Version:** 1.1
**Status:** Maintained

**Last Updated:** 2026-08-27

# Design Priorities

1. Recognition over recall
2. Paper before interface
3. Simplicity before features
4. Speed before decoration
5. Consistency before cleverness

# Philosophy: The interface should disappear behind the paper. The UI exists to showcase the Paper—not compete with it.

# Things We Don't Do:
No skeuomorphic craft graphics.
No textured backgrounds.
No decorative borders.
No unnecessary gradients.
No animations that distract from browsing.

# CSS Philosophy
Use semantic class names.
Favor CSS Grid for layout.
Use Flexbox for component alignment.
Prefer CSS variables for colors and spacing.
Minimize media queries through fluid layouts.
Avoid fixed widths whenever possible.

# Overall Experience
Card Supply Catalog should feel calm, uncluttered, and inviting. The interface should encourage browsing and rediscovery rather than data management. Users should spend their time looking at paper, not interacting with the application.

# Navigation and Layout
The desktop experience uses a sticky left sidebar for primary navigation, search, and filters so these controls remain reachable while browsing a long library. The main navigation contains Paper Library, Color Library, and Settings. Add Paper and Add Color remain visible as global header actions. On phone-sized screens, the sidebar returns to the normal page flow.

# Visual Hierarchy
Highest priority: Paper images
Secondary: paper pack name and the complete coordinating color palette
Tertiary: availability, owner, and tags
Lowest priority: buttons, controls, and settings

# Empty States
Empty Library
Friendly welcome message.
Prominent + Add Paper button.
No giant illustration.
No unnecessary decoration.
Missing Images - Show tasteful placeholders. 
Never make the user feel like something is "broken."

# Feedback
How the app talks to the user: 
Save successful
Paper Pack added
Images imported

Messages should be: 
short
positive
informative

# Motion
buttons highlight
dialogs fade in
image viewer opens smoothly

No bouncing, spinning or animated cards

# Icons
Icons should clarify actions and normally accompany labels. Compact familiar controls may be icon-only when space matters, but they must have an accessible name and, where useful, a tooltip. Examples include closing a panel, clearing Recently Added, and marking an available pack Used Up.

Examples:
✓ Settings
✓ Search
✓ Add

# Responsive Priorities
Primary: Laptop, iPad Landscape
Secondary: Desktop
Tertiary: Phone

Desktop and laptop experiences are optimized first. Tablet is a first-class supported experience. Phone support is functional but not the primary design target.

# Forms
Labels above fields.
Consistent spacing.
Related fields grouped together.
Required fields minimized.
Defaults provided whenever possible.

The Add Paper form remembers the owner, release year, availability, and backup-supply value from the most recently added pack. Entering a paper pack name may automatically load images from a matching folder in the selected image library.

# Error Philosophy
Make mistakes easy to recover from.
For example: 
Replace image
Undo delete (future)
Skip images
Edit metadata later

# Performance Goals
The application should feel instantaneous.

Target:
Startup < 1 second
Search updates immediately
Library scrolling remains smooth with hundreds of paper packs

# Accessibility
Good color contrast
Keyboard navigation
Visible focus indicators
Descriptive labels
Images don't rely on color alone

# Consistency Rules
Primary action always on the right.
Cancel always on the left.
Dialogs behave consistently.
Similar actions use the same wording throughout the app.

# Shared Product Layout

All products, including Paper Packs, Cards, Stamps & Dies, and future product types,
follow the same placement of metadata and calls to action in both Library and
Detail views. Use the established Paper/Card layout conventions when adding or
updating a product view.

- Library tiles place the product name, when the product has one, and Favorite
  indicator together at the top, above the images. Supporting metadata, colors,
  and tag chips follow the images; tile actions occupy the consistent lower action
  area. Preserve established context bars above the tile content.
- Detail views place the context label, product title, and Favorite indicator at
  the top, with the close control in the established upper-right position. Keep
  images prominent, with compact metadata and tag sections beside them on wide
  screens and below them when space is limited. Group Edit, Delete, and other
  applicable calls to action in the content area's Actions section, using the
  existing button hierarchy and destructive styling.

Product-specific fields may differ, and image galleries may need different amounts
of space, but metadata hierarchy, action placement, spacing, typography, and
responsive reading order must remain consistent. Do not invent titles, metadata,
or actions for products that do not support them merely to fill the layout.

# Flat Tag and Category Management
Tags appear once in the flat alphabetical Settings inventory. Categories are managed separately in a compact area, and category membership is displayed as removable metadata chips on each tag row. A tag may belong to multiple categories while retaining one stable identity. Settings does not present the taxonomy as a hierarchy or category tree.

# Category-Aware Tag Selection
Paper and Card Add/Edit forms use one shared global tag picker, with the same behavior intended for Stamp Sets. Every global tag is available to every product type. Selected tags are summarized as removable chips. Uncategorized tags are listed directly, while categorized tags appear inside collapsed category groups. Categories organize the picker but are never selectable assignments. A tag in multiple categories remains one stable tag, and every occurrence synchronizes through its ID. Search spans all global tags and returns one result per tag with category context. New tags are created only in Settings under Tags & Categories.

# Category-Aware Tag Filtering

Paper, Card, and Stamps & Dies Libraries share the same global-tag filter semantics. Standalone Tags provides uncategorized individual tag choices; multiple individual tags use AND behavior. Categories are compact, expandable filter groups. Selecting a category matches any of its member tags, while selecting members within that category narrows it using OR behavior. Separate categories and individual tags combine with AND behavior. Categories remain organizational and are never assigned to items. Library search matches tag display names by resolving each item's stable `tagIds` through the current global catalog; category names are not part of general search.

Library filter choices are product-specific and usage-based: derive relevant IDs from
the complete unfiltered Library, never from search results or the current matching
subset. Used uncategorized tags appear standalone. Categorized tags appear only
inside their categories, including each applicable category when membership is
multiple. Hide unused children and categories with no used children. Add/Edit and
Settings retain the universal global catalog, including unused tags; deprecated
`appliesTo` does not affect availability.

Valid filter selections and expanded categories survive refreshes. When actual
usage or category membership changes remove a selected control, clear that
constraint instead of retaining a hidden filter or translating its semantics.
If a category refinement loses all selected children, clear that category
constraint rather than broadening it to every remaining child.

# Global Tag Data Rules

Paper Packs, Cards, and future Stamp Sets share one global inventory. Items assign tags only through stable `tagIds`; display-name changes do not change assignments. Categories are one-level organizational metadata, may contain the same tag in more than one category, and are never item assignments. Every tag is universally available to every product type. Legacy `appliesTo` values may round-trip in old data but have no user-visible or behavioral effect.

# Image Quality
Images are the application's primary content.

The interface should maximize the size and clarity of paper thumbnails while maintaining a clean, consistent layout.

Whenever possible, images should be large enough for users to recognize patterns without opening the detail view.

# Delight
The app should have moments to delight the user. 
For example: when a new paper pack is added, it moves to the top of the available library and receives a green Recently Added context bar. That status remains until the user clears it from the card; users can restore it from the item's Edit form.

When in doubt, remove something instead of adding something.

# The Ultimate Test
Before adding any feature or visual element, ask:

Does this help the user find paper, or is it just adding interface?

Library modules within the same grid row stretch to equal height. Rows size independently
to their content; shorter modules may leave blank space at the bottom. Responsive
column widths remain unchanged. Library Favorite hearts use the Paper Pack inline
muted/rose presentation without changing each catalog's existing editing behavior.


Stamp & Die Owner follows the shared Paper owner picker in New/Edit Set. Library
tiles show owner beside Release Year; Detail labels Owner explicitly. Legacy sets
show "Owner not recorded" until assigned. The device default takes precedence over
the last owner used for a new Set; Edit preserves the saved assignment.
