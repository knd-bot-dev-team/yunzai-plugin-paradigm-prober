
import plugin from '../../lib/plugins/plugin.js'
import fetch from 'node-fetch'

const API_BASE_URL = 'https://api.prp.icel.site/api/v1'

export class ParadigmProber extends plugin {
  constructor () {
    super({
      name: 'ParadigmProber',
      dsc: 'Paradigm: Reboot Prober plugin',
      event: 'message',
      priority: 5000,
      rule: [
        {
          reg: '^ping$',
          fnc: 'ping'
        },
        {
          reg: '^prp-bind .+',
          fnc: 'bind'
        },
        {
          reg: '^prp-unbind$',
          fnc: 'unbind'
        },
        {
          reg: '^prp-whoami$',
          fnc: 'whoami'
        },
        {
          reg: '^prp-b50$',
          fnc: 'b50'
        },
        {
          reg: '^prp-song .+',
          fnc: 'song'
        },
        {
          reg: '^prp-submit .+',
          fnc: 'submit'
        },
        {
          reg: '^prp-stats$',
          fnc: 'stats'
        },
        {
          reg: '^来一首范曲',
          fnc: 'randomSong'
        }
      ]
    })
  }

  async ping (e) {
    await this.reply('pong')
  }

  async bind (e) {
    const args = e.msg.replace('prp-bind ', '').trim().split(' ')
    if (args.length !== 2) {
      await this.reply('Invalid command format. Use: #prp-bind <username> <password>')
      return
    }

    const [username, password] = args

    const formData = new URLSearchParams()
    formData.append('username', username)
    formData.append('password', password)

    try {
      const response = await fetch(`${API_BASE_URL}/user/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: formData
      })

      if (response.ok) {
        const data = await response.json()
        const token = data.access_token
        logger.info(`[ParadigmProber] Token received for ${username}: ${token}`)
        const redisKey = `prp:user:${e.user_id}`
        await redis.set(redisKey, JSON.stringify({ username, token }))
        await this.reply(`Successfully bound to ${username}`)
      } else {
        const errorData = await response.json()
        logger.error(`[ParadigmProber] Binding failed for ${username}. Status: ${response.status}, Body: ${JSON.stringify(errorData)}`)
        await this.reply(`Binding failed: ${errorData.detail}`)
      }
    } catch (error) {
      logger.error(`[ParadigmProber] An error occurred while binding ${username}.`)
      logger.error(error)
      await this.reply('An error occurred while trying to bind your account.')
    }
  }

  async unbind (e) {
    const redisKey = `prp:user:${e.user_id}`
    const result = await redis.del(redisKey)
    if (result) {
      await this.reply('Successfully unbound your account.')
    } else {
      await this.reply('You are not currently bound to any account.')
    }
  }

  async whoami (e) {
    const redisKey = `prp:user:${e.user_id}`
    const data = await redis.get(redisKey)
    if (data) {
      const { username } = JSON.parse(data)
      await this.reply(`You are currently bound to ${username}`)
    } else {
      await this.reply('You are not currently bound to any account.')
    }
  }

  async b50 (e) {
    const redisKey = `prp:user:${e.user_id}`
    const userData = await redis.get(redisKey)

    if (!userData) {
      await this.reply('You are not bound to any account. Use #prp-bind to bind your account.')
      return
    }

    // Acknowledge the command immediately and inform the user about the potential delay.
    await this.reply('正在获取您的B50数据，这可能需要一到两分钟，请稍候...')

    const { username, token } = JSON.parse(userData)
    logger.info(`[ParadigmProber] Token retrieved from Redis for ${username}: ${token}`)
    const url = `${API_BASE_URL}/records/${username}/export/b50`
    logger.info(`[ParadigmProber] Fetching B50 for ${username} from ${url}`)

    try {
      const response = await fetch(url, {
        headers: {
          'Authorization': `Bearer ${token}`
        },
        timeout: 120000 // Set timeout to 2 minutes (120,000 ms)
      })

      logger.info(`[ParadigmProber] B50 API response status: ${response.status}`)

      if (response.ok) {
        const imageBuffer = await response.buffer()
        await this.reply(imageBuffer)
        logger.info(`[ParadigmProber] B50 image sent successfully for ${username}.`)
      } else {
        const errorText = await response.text()
        logger.error(`[ParadigmProber] Failed to fetch B50 records for ${username}. Status: ${response.status}, Body: ${errorText}`)
        await this.reply(`获取B50记录失败，服务器返回状态码: ${response.status}`)
      }
    } catch (error) {
      logger.error(`[ParadigmProber] An error occurred while fetching B50 for ${username}.`)
      logger.error(error)
      if (error.name === 'AbortError') {
        await this.reply('获取B50数据超时，服务器未能及时响应。请稍后再试或联系Prober网站管理员。')
      } else {
        await this.reply('获取B50数据时发生未知错误。')
      }
    }
  }

  async song (e) {
    const songTitle = e.msg.replace('prp-song ', '').trim()

    try {
      const songsResponse = await fetch(`${API_BASE_URL}/songs`)
      if (!songsResponse.ok) {
        await this.reply('Failed to fetch song list.')
        return
      }

      const songs = await songsResponse.json()
      const song = songs.find(s => s.title.toLowerCase() === songTitle.toLowerCase())

      if (!song) {
        await this.reply(`Song "${songTitle}" not found.`)
        return
      }

      const songDetailsResponse = await fetch(`${API_BASE_URL}/songs/${song.song_id}`)
      if (!songDetailsResponse.ok) {
        await this.reply('Failed to fetch song details.')
        return
      }

      const songDetails = await songDetailsResponse.json()
      // Point directly to the local file path
      const cover_url = `file://${process.cwd().replace(/\\/g, '/')}/resources/cover/${songDetails.cover}`

      const img = await this.e.runtime.render('paradigm-prober', 'song/song', {
        ...songDetails,
        cover_url
      }, {
        retType: 'base64'
      })

      await this.reply(img)

    } catch (error) {
      console.error(error)
      await this.reply('An error occurred while fetching song information.')
    }
  }

  async submit (e) {
    const redisKey = `prp:user:${e.user_id}`
    const userData = await redis.get(redisKey)

    if (!userData) {
      await this.reply('You are not bound to any account. Use #prp-bind to bind your account.')
      return
    }

    const { username, token } = JSON.parse(userData)

    const args = e.msg.replace('prp-submit ', '').trim().split(' ')
    if (args.length < 3) {
      await this.reply('Invalid command format. Use: #prp-submit <song_title> <difficulty> <score>')
      return
    }

    const score = args.pop()
    const difficulty = args.pop()
    const songTitle = args.join(' ')

    try {
      // Get upload token
      const uploadTokenResponse = await fetch(`${API_BASE_URL}/user/me/upload-token`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      })

      if (!uploadTokenResponse.ok) {
        await this.reply('Failed to get upload token.')
        return
      }

      const { upload_token } = await uploadTokenResponse.json()

      // Find song_level_id
      const songsResponse = await fetch(`${API_BASE_URL}/songs`)
      if (!songsResponse.ok) {
        await this.reply('Failed to fetch song list.')
        return
      }

      const songs = await songsResponse.json()
      const song = songs.find(s => s.title.toLowerCase() === songTitle.toLowerCase())

      if (!song) {
        await this.reply(`Song "${songTitle}" not found.`)
        return
      }

      const songDetailsResponse = await fetch(`${API_BASE_URL}/songs/${song.song_id}`)
      if (!songDetailsResponse.ok) {
        await this.reply('Failed to fetch song details.')
        return
      }
      const songDetails = await songDetailsResponse.json()

      const songLevel = songDetails.song_levels.find(l => l.difficulty.toLowerCase() === difficulty.toLowerCase())

      if (!songLevel) {
        await this.reply(`Difficulty "${difficulty}" for song "${songTitle}" not found.`)
        return
      }

      // Submit record
      const submitResponse = await fetch(`${API_BASE_URL}/records/${username}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          upload_token,
          play_records: [
            {
              song_level_id: songLevel.song_level_id,
              score: parseInt(score)
            }
          ]
        })
      })

      if (submitResponse.status === 201) {
        await this.reply('Record submitted successfully.')
      } else {
        const errorData = await submitResponse.json()
        await this.reply(`Failed to submit record: ${errorData.detail}`)
      }

    } catch (error) {
      console.error(error)
      await this.reply('An error occurred while submitting your record.')
    }
  }

  async stats (e) {
    const redisKey = `prp:user:${e.user_id}`
    const userData = await redis.get(redisKey)

    if (!userData) {
      await this.reply('You are not bound to any account. Use #prp-bind to bind your account.')
      return
    }

    const { username, token } = JSON.parse(userData)

    try {
      const response = await fetch(`${API_BASE_URL}/statistics/${username}/b50`, {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      })

      if (response.ok) {
        const data = await response.json()
        const dates = data.map(d => d.date)
        const ratings = data.map(d => d.rating)

        const img = await this.e.runtime.render('paradigm-prober', 'stats/stats', {
          username,
          dates,
          ratings
        }, {
          retType: 'base64'
        })
        await this.reply(img)
      } else {
        await this.reply('Failed to fetch your stats.')
      }
    } catch (error) {
      console.error(error)
      await this.reply('An error occurred while fetching your stats.')
    }
  }

  async randomSong (e) {
    try {
      const songsResponse = await fetch(`${API_BASE_URL}/songs`)
      if (!songsResponse.ok) {
        await this.reply('Failed to fetch song list.')
        return
      }

      const songs = await songsResponse.json()
      const randomSong = songs[Math.floor(Math.random() * songs.length)]

      const songDetailsResponse = await fetch(`${API_BASE_URL}/songs/${randomSong.song_id}`)
      if (!songDetailsResponse.ok) {
        await this.reply('Failed to fetch song details.')
        return
      }

      const songDetails = await songDetailsResponse.json()
      // Point directly to the local file path
      const cover_url = `file://${process.cwd()}/resources/cover/${songDetails.cover}`

      const img = await this.e.runtime.render('paradigm-prober', 'song/song', {
        ...songDetails,
        cover_url
      }, {
        retType: 'base64',
        message: e
      })

      await this.reply(img)
    } catch (error) {
      console.error(error)
      await this.reply('An error occurred while fetching song information.')
    }
  }
}
