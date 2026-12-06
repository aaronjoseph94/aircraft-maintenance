# Organization

> **In short:** system administrators record who the install's organization is (name, contact, address, optional operator certificate number) and how the app looks: an accent colour from six presets, a logo, icons and a default aircraft photo, under Settings → Organization.

<img src="images/settings-look.png" alt="The Look section of Settings in the demo: accent colour presets Cobalt, Navy, Indigo, Violet, Plum and Slate with a preview, and the Logo upload below" width="720">

Each install serves one organization. Its Flight Programs are divisions of
it. System administrators record who that organization is, and how the app
looks for it, under **Settings → Organization**.

## Details

The **Details** block (`/settings#organization-details`) holds:

| Field              | Rules                                                                                           |
| ------------------ | ----------------------------------------------------------------------------------------------- |
| Name               | Required. 1 to 60 characters on one line.                                                       |
| Short name         | Optional. Up to 20 characters, for places with little room.                                     |
| Address            | Optional. The same address fields as elsewhere, with a contact name, email and phone.           |
| Website            | Optional. `https://` is added when left out; a user name or password in the address is refused. |
| Certificate number | Optional. The operator certificate number, if the organization holds one. Up to 40 characters.  |

**Hidden characters.** The name and short name refuse invisible
characters that reorder or hide text (reading-direction overrides and
marks, zero-width spaces, control characters), so the app never shows a name
that reads differently from its letters. The joiners that some scripts and
emoji need are allowed. A name saved before this rule still reads, and the
app shows it without those characters. The deploy refuses them in the
install's app name in the same way.

**Who may edit.** Only system administrators. The server refuses everyone
else, and the form loads the full record from an administrators-only read.

**Who sees what.** Every view, owners and board members included, reads the
name, short name, website, certificate number and the address's postal lines.
The contact name, email and phone are seen only by system administrators.

**Where it shows today.** On **About these records** (`/about`): the name
with its certificate number (for example "Skyline Aviation, certificate
number SKY123"), then the postal address. The section appears once the
organization is saved. Records packages name it too: the README opens with
the name and an "Organization:" line with the certificate number, and the band
at the top of each page of `records.pdf` repeats that line, as does the band
of the status sheet. The board summary PDF opens with the name alone, without
the certificate number, and a component's removal tag fills its company with
the name. Until an organization is saved, the exports name the install and
the removal tag names the active Flight Program.

**The address's company line.** The address has its own **Company /
organization** field. About these records leaves that line out when it
repeats the organization's name, so the name never prints twice. Fill it
only when the postal address needs a different company line, for example a
hangar or a parent company.

**Saving.** Changes need a connection; offline, and until the full record
has loaded, the block reads "Reconnect to change." or stays read-only. Each
save keeps a new version and writes one row in the
[change history](change-history.md) listing only the fields that changed. A
save that changes nothing says "No changes to save." and writes nothing. If
another administrator saved first, the stale-save review shows their values
beside yours, with **Keep mine**, **Use theirs** and **Cancel**.

If the stored details cannot be read, the block says so; saving the form
again replaces them.

## Look

The **Look** block (`/settings#organization-look`) sets the install's
**accent color**: Cobalt (the standard, Sky blue `#1F5FCF`), Navy, Indigo,
Violet, Plum or Slate. A preview shows a button, a link and a tab in the
chosen color before you save.

**Cobalt changed with the Sky design.** The standard accent was `#2563EB`
and is now the Sky blue `#1F5FCF` (`#9CBCFF` in the dark theme), under the
same name. Every install on Cobalt, chosen or by default, turns Sky blue on
update with nothing to save. Home-screen icons generated from the accent
before the update keep the old blue until they are generated again.

**Where it shows.** Buttons, links, focus rings, tabs, charts and the
header band, with the phone browser's bar over it, in every view and on the
sign-in screen, in the light and dark themes. Status keeps
its own colors (green, gold and red), and PDFs, email and the home-screen
icon's theme color keep the standard look.

**Contrast.** Every preset keeps text at 4.5:1 or more and the accent at
4.5:1 against the page in both themes, so it meets WCAG AA for normal and
large text. The fill that marks a selected chip, switch or radio keeps
3:1 on every surface, with a lighter shade of its own in the dark theme.
A test checks each preset.

**When it applies.** At once for everyone signed in, once their device has
the change. A device paints the accent it last showed (`localStorage` key
`mr-accent`) before the app loads, and keeps it until the workspace's copy
of the organization is open, so a reload never flashes another color; the
sign-in screen follows within about a minute. In the demo the accent
applies in the app only.

**Saving.** As with Details: system administrators only, checked on the
server; a connection is needed, and offline the choices read "Reconnect to
change."; each save keeps a new version with one change-history row; and if
another administrator saved first, the stale-save review opens. An accent
saved by a newer release that this one does not know shows as Cobalt, and
the next accent you save replaces it.

### Logo

The **Logo** row takes a PNG, JPEG or WebP image. The browser draws it
again as a PNG of at most 1024 pixels on its longest side, keeping
transparency; the server then checks the PNG by its bytes (at most 1 MiB)
before storing anything. SVG is refused everywhere. Anyone who opens the
app's address sees the logo.

The logo replaces the name on the top bar (up to 54px tall, 32px on a
phone), with the name as its text alternative; in the dark theme it sits on
a white tile. If
it cannot load, for example offline before the device has fetched a new
version, the name shows instead, never a broken image. **Remove logo**
returns to the name and keeps the file, so the change history still names
it.

### Icons

The **Icons** row makes the four home-screen icons (192, 512, a 512
maskable one and the 180-pixel Apple touch icon) from one image, on a white
background, on the accent's fill, or filling the square with the image.
Each keeps the image inside its central 80%, except a filled square's
ordinary icons; the maskable icon always does, so Android's round or
squircle crop never cuts it. **Use the standard icons** returns to the
bundled ones.

iPhones keep the icon they were installed with: a new icon reaches an
iPhone only when the app is added to the home screen again.

### Default aircraft photo

The **Default aircraft photo** row replaces the picture shown for aircraft
without their own photo, on the Overview, in each aircraft's detail and in
the owner portal. "Shown for aircraft without their own photo. Anyone who
opens the app's address can see it." The browser fits the chosen image
inside 1280 × 500 pixels on a transparent ground and saves it as WebP; the
server accepts a WebP or PNG of exactly that size, at most 1 MiB, holding
image data. **Use the original** returns to the bundled photo and keeps the
file. If the photo cannot load, the bundled one shows instead. See
[aircraft photos](aircraft-photos.md#default-aircraft-photo).

**In the demo** the logo and the photo show in the app, but the icons and
the sign-in screen keep the standard ones; Settings says so.

### Uploads

Uploads need a connection and are for system administrators only, checked
on the server before any file is checked or stored. The browser checks the
prepared images by the server's rules first, so a refusal comes before a
slow upload. Those rules also refuse a decompression bomb, which no image
the browser prepares can be: a file declaring more pixels than four times
what the browser makes for that kind (`*_MAX_PIXELS` in
`src/domain/brandingImageSizes.ts`) gets "This image is too large to open
safely." and what to choose instead, and a PNG whose image data inflates to
more than its declared size needs is refused as not a PNG.

Photos rarely fit a logo or icons. The browser stores each as a lossless
PNG, and a photo's detail makes that PNG larger than the limit (1 MiB for
the logo, 256 KiB for each icon), however small the photo's own file is. The Look
block then says "This image has too much detail for a logo." (or "for an
icon.") and asks for a simpler image, such as a logo on a plain
background. Each upload that changes the branding keeps a new version with one
change-history row naming each file's SHA-256, type, size and dimensions; an
image already in place changes nothing. An administrator may upload 20
times an hour.

### Removing a replaced image

A replaced logo, icon set or default aircraft photo stays on file, and
stays public at its own address, so old PDFs and devices can still show it.
When it must go, for example a photo of a person, **Replaced images** in
the Look block lists each image the install no longer shows, with when and
by whom it was uploaded. "Removing deletes the file here. Copies already on
devices or in saved PDFs stay where they are." Enter a reason and choose
**Remove image**.

- **What it does.** The file is deleted from file storage, all four for an
  icon set. Off-site exports made before the removal still hold it: each
  daily export for 90 days, and a monthly archive forever
  ([backup and restore](runbooks/backup-restore.md)). The
  branding keeps a new version that copies the look as it was and names
  the removed image and each file's SHA-256, with one change-history row
  (`branding.image_removed`) recording who, when and why. The list then
  shows the image under **Removed**, with the reason.
- **What it refuses.** An image in use ("This image is in use. Replace it
  or return to the standard one first."), a removal with no reason ("Enter
  a reason."), an image already removed ("This image was already
  removed."), and a removal sent from a list read before another branding
  change, which is refused as changed by someone else. Each writes nothing.
  It is for system administrators only and needs a connection.
- **When it is gone.** Convex answers 404 for the image at once. Any browser
  or proxy that fetched it, Cloudflare's edge among them, may keep its bytes
  for up to five minutes (`max-age=300`). The app's own address serves only the
  image in use, so the removed one is never served there. A device drops
  its copy the next time the app asks for that image and gets a 404.
- **The list** covers the newest 100 branding versions; older removals stay
  in the change history. A version that cannot be read is listed as such.
  It shows images among the newest 400 uploaded files (an icon set is four)
  and says so when there are older ones; those appear as newer ones are
  removed.
- **In the demo** a replaced image keeps only its record, not its bytes, so
  removal works the same and nothing more is stored.

### Repairing the branding

If the stored branding cannot be read, everyone sees the standard look and
the Look block says "The saved branding cannot be read. Reset it to the
defaults." with **Reset to the defaults**, which keeps a new version with
the standard look and one change-history row. The reset is offered only
then. Until it is used, the accent and image forms are locked, because
their saves would fail on the unreadable row.
